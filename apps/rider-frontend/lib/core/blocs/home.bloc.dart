import 'package:ridy/core/blocs/location.bloc.dart';
import 'package:ridy/core/blocs/settings.bloc.dart';
import 'package:ridy/core/enums/map_provider.prod.dart';
import 'package:graphql/client.dart' show QueryOptions, FetchPolicy, gql;
import 'package:ridy/features/home/presentation/blocs/home.extensions.dart';
import 'package:ridy/config/locator/locator.dart';
import 'package:ridy/core/datasources/graphql_datasource.dart';
import 'package:ridy/core/graphql/documents/get_route_distance.graphql.dart';
import '../../features/home/features/welcome/presentation/premium_notifier.dart';
import 'package:api_response/api_response.dart';
import 'package:collection/collection.dart';
import 'package:flutter/foundation.dart';
import 'package:flutter_common/core/entities/payment_method_union.dart';
import 'package:flutter_common/core/enums/order_status.dart';
import 'package:freezed_annotation/freezed_annotation.dart';
import 'package:generic_map/generic_map.dart';
import 'package:hydrated_bloc/hydrated_bloc.dart';
import 'package:injectable/injectable.dart';
import 'package:ridy/core/entities/place.prod.dart';

import 'package:ridy/core/datasources/geo_datasource.dart';
import 'package:ridy/core/enums/order_status.prod.dart';
import 'package:ridy/core/enums/payment_mode.prod.dart';
import 'package:ridy/core/graphql/documents/calculate_fare.graphql.dart';
import 'package:ridy/core/graphql/fragments/active_order.fragment.graphql.dart';
import 'package:ridy/core/graphql/fragments/ephemeral_message.fragment.graphql.dart';
import 'package:ridy/core/graphql/fragments/point.extensions.dart';
import 'package:ridy/core/graphql/fragments/point.fragment.graphql.dart';
import 'package:ridy/core/graphql/fragments/review_parameter.fragment.graphql.dart';
import 'package:ridy/core/graphql/fragments/ride_option.fragment.graphql.dart';
import 'package:ridy/core/graphql/fragments/service.fragment.graphql.dart';
import 'package:ridy/core/graphql/fragments/service_category.fragment.graphql.dart';
import 'package:ridy/core/graphql/schema.gql.dart';
import 'package:ridy/core/repositories/firebase_repository.dart';
import 'package:ridy/core/repositories/order_repository.dart';

import '../../features/home/domain/repositories/home_repository.dart';

part 'home.state.dart';
part 'home.event.dart';
part 'home.bloc.freezed.dart';

/// Asks the backend (reverse geocode) for the city/district of a place.
/// Returns null if it can't be determined.
Future<String?> _cityOfPlace(Place place) async {
  try {
    final settings = locator<SettingsCubit>().state;
    final res = await locator<GraphqlDatasource>().query<String?>(
      QueryOptions<String?>(
        document: gql(r'''
          query ReverseGeocodeCity(
            $lat: Float!
            $lng: Float!
            $language: String!
            $provider: GeoProvider!
          ) {
            reverseGeocode(
              location: { lat: $lat, lng: $lng }
              language: $language
              provider: $provider
            ) {
              city
            }
          }
        '''),
        fetchPolicy: FetchPolicy.cacheFirst,
        variables: {
          'lat': place.latLng.latitude,
          'lng': place.latLng.longitude,
          'language': settings.locale,
          'provider': settings.mapProvider.toGql().name,
        },
        parserFn: (data) => data['reverseGeocode']?['city'] as String?,
      ),
    );
    final city = res.data?.trim().toLowerCase();
    return (city == null || city.isEmpty) ? null : city;
  } catch (_) {
    return null;
  }
}

/// True when all waypoints are in the same city. A place whose city can't
/// be determined is ignored, so it never blocks a booking by itself.
Future<bool> waypointsInSameCity(List<Place> waypoints) async {
  if (waypoints.length < 2) return true;
  final cities = await Future.wait(waypoints.map(_cityOfPlace));
  debugPrint('[CityCheck] $cities');
  final known = cities
      .whereType<String>()
      .map((c) => c
          .split('|')
          .map((e) => e.trim())
          .where((e) => e.isNotEmpty)
          .toSet())
      .toList();
  if (known.length < 2) return true;
  // Same city if every place shares at least one name with the first place
  final first = known.first;
  return known.skip(1).every((names) => names.intersection(first).isNotEmpty);
}

@lazySingleton
class HomeBloc extends Bloc<HomeEvent, HomeState> {
  final HomeRepository homeRepository;
  final OrderRepository orderRepository;
  final GeoDatasource geoDatasource;
  final FirebaseRepository firebaseRepository;
  final GeoDatasource geoDataSource;

  HomeBloc(
    this.homeRepository,
    this.geoDatasource,
    this.orderRepository,
    this.firebaseRepository,
    this.geoDataSource,
  ) : super(HomeState(waypoints: [null, null], driversAround: [])) {
    on<HomeEvent>((event, emit) async {
      switch (event) {
        case HomeEvent$OnStarted(:final authenticated):
          if (authenticated) {
            await firebaseRepository.initializeNotificationListener();
            firebaseRepository.retrieveAndUpdateFcmToken();
            orderRepository.startListeningToActiveOrders();
            orderRepository.refreshActiveOrders();
            orderRepository.getEphemeralMessages();
            await Future.wait([
              emit.forEach(
                orderRepository.activeOrdersStream,
                onData: (data) {
                  // Ignore transient error/non-loaded emissions (e.g. from websocket
                  // reconnects) so a flaky connection doesn't wipe out a just-created
                  // active order and kick the rider back to the home screen.
                  if (!data.isLoaded) {
                    return state;
                  }
                  add(const HomeEvent.driverRouteRequested());
                  return state.copyWith(currentOrdersResponse: data);
                },
                onError: (error, stackTrace) => state,
              ),
              emit.forEach(
                orderRepository.ephemeralMessagesStream,
                onData: (data) {
                  return state.copyWith(ephemeralMessages: data.data ?? []);
                },
                onError: (error, stackTrace) => state,
              ),
              emit.forEach(
                geoDatasource.currentAddress,
                onData: (data) {
                  if (state.waypoints.firstOrNull == null &&
                      data.data != null) {
                    try {
                      state.mapViewController?.moveCamera(
                        data.data!.latLng,
                        14,
                      );
                    } catch (_) {}
                    return state.copyWith(
                      currentLocationResponse: data,
                      waypoints: state.waypoints
                          .mapIndexed(
                            (index, e) =>
                                index == 0 && e == null ? data.data : e,
                          )
                          .toList(),
                    );
                  } else {
                    return state.copyWith(currentLocationResponse: data);
                  }
                },
              ),
            ]);
          }
          break;

        case HomeEvent$DriverRouteRequested():
          final driverLoc = state.activeOrder?.driver?.location;
          final dest = state.activeOrder?.nextDestination;
          if (driverLoc == null ||
              dest == null ||
              dest.role != Enum$WaypointRole.Pickup) {
            if (state.driverRoute.isNotEmpty)
              emit(state.copyWith(driverRoute: []));
            break;
          }
          final last = state.driverRouteFetchedAt;
          if (last != null && DateTime.now().difference(last).inSeconds < 20)
            break;
          emit(state.copyWith(driverRouteFetchedAt: DateTime.now()));
          final d = driverLoc.toLatLng;
          final p = dest.toPlace.latLng;
          final res = await locator<GraphqlDatasource>().query(
            Options$Query$GetRouteDistance(
              variables: Variables$Query$GetRouteDistance(
                input: Input$GetRouteDistanceInput(
                  points: [
                    Input$PointInput(lat: d.latitude, lng: d.longitude),
                    Input$PointInput(lat: p.latitude, lng: p.longitude),
                  ],
                ),
              ),
            ),
          );
          final dirs = res.data?.getRouteDistance.directions ?? [];
          if (dirs.isNotEmpty) {
            final firstFit = state.driverRoute.isEmpty;
            emit(
              state.copyWith(
                driverRoute: dirs
                    .map((e) => Fragment$Coordinate(lat: e.lat, lng: e.lng))
                    .toList(),
              ),
            );
            if (firstFit) {
              try {
                state.mapViewController?.fitBounds([d, p]);
              } catch (_) {}
            }
          }
          break;

        case HomeEvent$OnMapReady(:final controller):
          emit(state.copyWith(mapViewController: controller));
          break;

        case HomeEvent$InitializeWelcome(:final pickupPoint):
          emit(
            HomeState(
              currentOrdersResponse: state.currentOrdersResponse,
              selectedPaymentMethod: state.selectedPaymentMethod,
              mapViewController: state.mapViewController,
              waypoints: [pickupPoint, null],
              driversAround: [],
              orderSubmissionPage: OrderSubmissionPage.welcome,
            ),
          );
          if (state.mapViewController != null &&
              state.waypoints.firstOrNull != null) {
            try {
              state.mapViewController!.moveCamera(
                state.waypoints.firstOrNull!.latLng,
                16,
              );
            } catch (_) {}
            await _showDriversAround(
              waypoints: [state.waypoints.firstOrNull!, null],
              emitter: emit,
            );
          }
          break;

        case HomeEvent$ChangeOrderSubmissionPage(:final orderSubmissionPage):
          emit(state.copyWith(orderSubmissionPage: orderSubmissionPage));
          if (orderSubmissionPage == OrderSubmissionPage.welcome &&
              state.waypoints.firstOrNull != null) {
            try {
              state.mapViewController?.moveCamera(
                state.waypoints.firstOrNull!.latLng,
                16,
              );
            } catch (_) {}
            await _showDriversAround(
              waypoints: [state.waypoints.firstOrNull!, null],
              emitter: emit,
            );
          }
          break;

        case HomeEvent$OnRideOptionSelected():
          emit(
            state.copyWith(
              orderType: Enum$TaxiOrderType.Ride,
              selectedServiceCategory: null,
              selectedService: null,
              ridePreviewFareResponse: ApiResponse.initial(),
            ),
          );
          break;

        case HomeEvent$OnDeliveryOptionSelected():
          emit(
            state.copyWith(
              orderType: Enum$TaxiOrderType.ParcelDelivery,
              selectedServiceCategory: null,
              selectedService: null,
              ridePreviewFareResponse: ApiResponse.initial(),
            ),
          );
          break;

        case HomeEvent$OnMapMoved(:final selectedLocation):
          switch (state.orderSubmissionPage) {
            case OrderSubmissionPage.welcome:
              if (selectedLocation.data == null) return;
              emit(
                state.copyWith(
                  waypoints: state.waypoints
                      .mapIndexed((i, e) => i == 0 ? selectedLocation.data : e)
                      .toList(),
                ),
              );
              await _showDriversAround(
                waypoints: state.currentWaypoints
                    .mapIndexed(
                      (index, e) => index == 0 ? selectedLocation.data : e,
                    )
                    .toList(),
                emitter: emit,
              );
              break;

            case OrderSubmissionPage.confirmLocation:
              emit(state.copyWith(selectedLocationResponse: selectedLocation));
              break;

            default:
              break;
          }
          break;

        case HomeEvent$OnAddStop():
          emit(
            state.copyWith(
              waypoints: state.waypoints.followedBy([null]).toList(),
            ),
          );
          break;

        case HomeEvent$FocusOnWaypoint(:final index):
          emit(state.copyWith(selectedWaypointIndex: index));
          break;

        case HomeEvent$OnRemoveStop(:final index):
          final locations = [...state.waypoints];
          locations.removeAt(index);
          emit(state.copyWith(waypoints: locations));
          break;

        case HomeEvent$OnWaypointConfirmed():
          final locations = [...state.waypoints];
          locations[state.selectedWaypointIndex!] =
              state.selectedLocationResponse.data!;
          emit(
            state.copyWith(
              waypoints: locations,
              orderSubmissionPage: OrderSubmissionPage.rideWaypointsInput,
            ),
          );
          break;

        case HomeEvent$ShowConfirmWaypoint(:final selectedLocation):
          emit(
            state.copyWith(
              selectedLocationResponse: ApiResponse.loaded(selectedLocation),
              orderSubmissionPage: OrderSubmissionPage.confirmLocation,
            ),
          );
          try {
            state.mapViewController?.moveCamera(selectedLocation.latLng, 16);
          } catch (_) {}
          break;

        case HomeEvent$OnCouponCodeUpdated(:final couponCode):
          emit(state.copyWith(couponCode: couponCode));
          break;
        case HomeEvent$OnExitPreview():
          emit(state.copyWith(ridePreviewFareResponse: ApiResponse.initial()));
          break;

        case HomeEvent$ShowPreview(:final destination):
          if (destination != null) {
            final pickup =
                state.waypoints.firstOrNull ??
                locator<LocationCubit>().state.place;
            if (pickup == null) {
              emit(
                state.copyWith(
                  ridePreviewFareResponse: ApiResponse.error(
                    'Pickup location was not determined (Probably due to location services or permissions). Please select a pickup location',
                  ),
                ),
              );
              emit(
                state.copyWith(ridePreviewFareResponse: ApiResponse.initial()),
              );
              return;
            }
            emit(state.copyWith(waypoints: [pickup, destination]));
          }
          if (state.waypoints.nonNulls.length < 2) {
            emit(
              state.copyWith(
                ridePreviewFareResponse: ApiResponse.error(
                  'Please select a destination',
                ),
              ),
            );
            emit(
              state.copyWith(ridePreviewFareResponse: ApiResponse.initial()),
            );
            return;
          }

          emit(state.copyWith(ridePreviewFareResponse: ApiResponse.loading()));
          final result = await orderRepository.calculateFare(
            args: Input$CalculateFareInput(
              points: state.waypoints.nonNulls.toList().toGql,
              orderType: state.orderType,
            ),
          );
          if (result.isLoaded) {
            final fares = result.mapData((data) => data.getFares);

            final desiredCategoryKey =
                state.orderType == Enum$TaxiOrderType.ParcelDelivery
                ? 'cargo'
                : 'passengerauto';

            final selectedCategory = fares.data?.services.firstWhereOrNull((
              category,
            ) {
              final categoryKey = category.name.trim().toLowerCase().replaceAll(
                RegExp(r'[\s-]+'),
                '',
              );

              return categoryKey == desiredCategoryKey;
            });

            final pickedId = selectedServiceIdNotifier.value;
            final pickedCategory = pickedId == null
                ? null
                : fares.data?.services.firstWhereOrNull(
                    (cat) => cat.services.any((s) => s.id == pickedId),
                  );
            final catPickId = selectedCategoryIdNotifier.value;
            final catPicked = catPickId == null
                ? null
                : fares.data?.services.firstWhereOrNull(
                    (cat) => cat.id == catPickId,
                  );
            final categoryToUse =
                pickedCategory ??
                catPicked ??
                selectedCategory ??
                fares.data?.services.firstOrNull;

            final serviceToUse =
                categoryToUse?.services.firstWhereOrNull(
                  (s) => s.id == pickedId,
                ) ??
                categoryToUse?.services.firstWhereOrNull(
                  (s) =>
                      s.name.toLowerCase().contains('premium') ==
                      premiumSelectedNotifier.value,
                ) ??
                categoryToUse?.services.firstOrNull;

            debugPrint(
              '[Rider HomeBloc] Fare category selected: '
              '${categoryToUse?.name}, '
              'service: ${serviceToUse?.name}, '
              'orderType: ${state.orderType}',
            );

            emit(
              state.copyWith(
                ridePreviewFareResponse: result,
                selectedServiceCategory: categoryToUse,
                selectedService: serviceToUse,
                selectedDateTime: null,
              ),
            );

            try {
              state.mapViewController?.fitBounds(
                state.waypoints.nonNulls.toList().latLngs,
              );
            } catch (_) {
              // Map may already be disposed if full-screen booking summary is showing; ignore.
            }
          }
          if (result.isError) {
            emit(
              state.copyWith(
                orderSubmissionPage: OrderSubmissionPage.welcome,
                waypoints: [state.waypoints.first, null],
                driversAround: [],
                ridePreviewFareResponse: ApiResponse.error(
                  result.errorMessage ?? '',
                ),
              ),
            );
            if (state.waypoints.firstOrNull?.latLng != null) {
              try {
                state.mapViewController?.moveCamera(
                  state.waypoints.firstOrNull!.latLng,
                  16,
                );
              } catch (_) {}
              await _showDriversAround(
                waypoints: [state.waypoints.firstOrNull!, null],
                emitter: emit,
              );
            }
          }

          break;

        case HomeEvent$SubmitOrder(
            :final selectedDateTime,
            :final passengerName,
            :final passengerMobileNumber,
            :final sendOtpToPassenger,
          ):
          firebaseRepository.retrieveAndUpdateFcmToken();

          final selectedService = state.selectedService;

          if (selectedService == null) {
            emit(
              state.copyWith(
                createOrderResponse: ApiResponse.error(
                  'Please select a service',
                ),
              ),
            );
            return;
          }

          final serviceId = int.tryParse(selectedService.id);

          if (serviceId == null) {
            emit(
              state.copyWith(
                createOrderResponse: ApiResponse.error(
                  'Invalid service selected',
                ),
              ),
            );
            return;
          }

          // Only allow rides where pickup and drop-off are in the same city
          final bookingWaypoints = state.waypoints.nonNulls.toList();
          if (bookingWaypoints.length > 1) {
            // loading disables the buttons while the city check runs
            emit(state.copyWith(createOrderResponse: ApiResponse.loading()));
            final sameCity = await waypointsInSameCity(bookingWaypoints);
            if (!sameCity) {
              emit(
                state.copyWith(
                  createOrderResponse: ApiResponse.error(
                    'Pickup and drop-off must be in the same city. '
                    'Intercity rides are not allowed.',
                  ),
                ),
              );
              // reset so the message shows again on the next tap
              emit(
                state.copyWith(createOrderResponse: ApiResponse.initial()),
              );
              return;
            }
          }

          debugPrint(
            '[Rider HomeBloc] Submitting order with serviceId=$serviceId, '
            'serviceName=${selectedService.name}',
          );

          emit(
            state.copyWith(
              createOrderResponse: ApiResponse.loading(),
              selectedDateTime: selectedDateTime,
            ),
          );

          final result = await orderRepository.createOrder(
            args: Input$CreateOrderInput(
              waypoints: state.waypoints.nonNulls.toList().toWaypointInputGql,
              orderType: state.orderType,
              paymentMode: state.selectedPaymentMethod?.toEntity,
              paymentMethodId: state.selectedPaymentMethod?.id,
              serviceId: serviceId,
              couponCode: state.couponCode,
              twoWay: state.isTwoWayRide,
              waitTime: state.waitTime,
              intervalMinutes: selectedDateTime != null
                  ? selectedDateTime.difference(DateTime.now()).inMinutes
                  : 0,
              optionIds: state.rideOptions.map((e) => e.id).toList(),
              passengerName: passengerName,
              passengerMobileNumber: passengerMobileNumber,
              sendOtpToPassenger: sendOtpToPassenger,
            ),
          );
          if (result.isLoaded) {
            // Order created successfully — update the active orders stream first so the
            // "Ride Requested" screen appears, then reset form fields.
            emit(
              state.copyWith(
                createOrderResponse: result,
                currentOrdersResponse: result,
              ),
            );
            // Small delay so the UI has one frame to react to the active order before
            // we clear the submission form state.
            await Future.delayed(const Duration(milliseconds: 100));
            emit(
              state.copyWith(
                createOrderResponse: ApiResponse.initial(),
                ridePreviewFareResponse: ApiResponse.initial(),
                selectedDateTime: null,
                selectedService: null,
                selectedServiceCategory: null,
                senderContact: null,
                receiverContact: null,
                waypoints: [state.waypoints.firstOrNull, null],
                orderSubmissionPage: OrderSubmissionPage.welcome,
              ),
            );
          } else {
            // Order failed — show error, keep user on preview screen
            emit(state.copyWith(createOrderResponse: result));
            await Future.delayed(const Duration(seconds: 3));
            emit(state.copyWith(createOrderResponse: ApiResponse.initial()));
          }
          break;

        case HomeEvent$ChangeTrackOrderPage():
          emit(state.copyWith(page: event.page));
          if (event.page == TrackOrderPage.overview) {
            await orderRepository.updateLastSeenMessages(
              orderId: state.activeOrder!.id,
              lastSeenMessageId: null,
            );
          }
          break;

        case HomeEvent$OnChatMessageSent(:final message):
          if (message.isNotEmpty) {
            emit(state.copyWith(sendMessageState: ApiResponse.loading()));
            final result = await orderRepository.sendMessage(
              orderId: state.activeOrder!.id,
              message: message,
            );
            emit(state.copyWith(sendMessageState: result));
            if (result.isLoaded) {
              emit(state.copyWith(sendMessageState: ApiResponse.initial()));
            }
          }
          break;

        case HomeEvent$CancelRide():
          emit(state.copyWith(cancelOrderResponse: ApiResponse.loading()));
          final result = await orderRepository.cancelOrder(
            orderId: event.orderId,
            reasonId: event.cancelReasonId,
            reasonText: event.cancelReasonNote,
          );
          emit(state.copyWith(cancelOrderResponse: result));
          if (result.isLoaded) {
            emit(state.copyWith(cancelOrderResponse: ApiResponse.initial()));
          }
          if (state.waypoints.firstOrNull?.latLng != null) {
            try {
              state.mapViewController?.moveCamera(
                state.waypoints.firstOrNull!.latLng,
                16,
              );
            } catch (_) {}
            await _showDriversAround(
              waypoints: [state.waypoints.firstOrNull!, null],
              emitter: emit,
            );
          }
          break;

        case HomeEvent$OnServiceCategorySelected(:final serviceCategory):
          emit(
            state.copyWith(
              selectedServiceCategory: serviceCategory,
              selectedService: null,
            ),
          );
          break;

        case HomeEvent$OnServiceSelected(:final service, :final value):
          if (value) {
            emit(state.copyWith(selectedService: service));
          } else {
            emit(state.copyWith(selectedService: null));
          }
          break;

        case HomeEvent$OnPaymentMethodSelected(:final paymentMethod):
          emit(state.copyWith(selectedPaymentMethod: paymentMethod));
          break;

        case HomeEvent$OnRidePreferencesUpdated(
          :final isTwoWayTrip,
          :final waitTime,
          :final rideOptions,
        ):
          emit(
            state.copyWith(
              isTwoWayRide: isTwoWayTrip,
              waitTime: waitTime,
              rideOptions: rideOptions,
            ),
          );
          break;

        case HomeEvent$OnReviewSubmitted(
          :final orderId,
          :final rating,
          :final comment,
          :final parameters,
          :final isFavorite,
        ):
          emit(state.copyWith(reviewSubmissionState: ApiResponse.loading()));
          final result = await orderRepository.submitReview(
            orderId: orderId,
            rating: rating,
            comment: comment,
            reviewParameters: parameters.map((e) => int.parse(e.id)).toList(),
            isFavorite: isFavorite,
          );
          emit(state.copyWith(reviewSubmissionState: result));
          add(
            HomeEvent.initializeWelcome(
              pickupPoint: state.waypoints.firstOrNull,
            ),
          );
          break;

        case HomeEvent$MarkEphemeralMessageAsSeen(:final ephemeralMessageId):
          emit(state.copyWith(reviewSubmissionState: ApiResponse.initial()));
          orderRepository.markEphemeralMessageAsSeen(
            messageId: ephemeralMessageId,
          );
          add(
            HomeEvent.initializeWelcome(
              pickupPoint: state.waypoints.firstOrNull,
            ),
          );
          break;
      }
    });
  }

  Future<void> _showDriversAround({
    required List<Place?> waypoints,
    required Emitter<HomeState> emitter,
  }) async {
    if (waypoints.first == null) {
      emitter(state.copyWith(driversAround: []));
      return;
    }
    final driversAround = await homeRepository.getDriversAround(
      waypoints.first!.latLng,
    );
    emitter(
      state.copyWith(
        driversAround: driversAround.data ?? [],
        waypoints: waypoints,
      ),
    );
  }

  void cancelRide({
    required String orderId,
    required String? cancelReasonId,
    required String? cancelReasonNote,
  }) => add(
    HomeEvent.cancelRide(
      orderId: orderId,
      cancelReasonId: cancelReasonId,
      cancelReasonNote: cancelReasonNote,
    ),
  );

  void onPaymentMethodSelected(PaymentMethodUnion paymentMethod) =>
      add(HomeEvent.onPaymentMethodSelected(paymentMethod: paymentMethod));

  void onServiceCategorySelected(
    Fragment$ServiceCategory fragment$serviceCategory,
  ) => add(
    HomeEvent.onServiceCategorySelected(
      serviceCategory: fragment$serviceCategory,
    ),
  );

  // @override
  // HomeState? fromJson(Map<String, dynamic> json) => HomeState.fromJson(json);

  // @override
  // Map<String, dynamic>? toJson(HomeState state) => state.toJson();

  @override
  void onChange(Change<HomeState> change) {
    // if (kDebugMode) {
    //   Logger().d('HomeBloc state changed: ${change.currentState} -> ${change.nextState}');
    // }
    super.onChange(change);
  }
}
