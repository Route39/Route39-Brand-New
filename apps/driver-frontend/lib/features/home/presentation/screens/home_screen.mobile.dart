import 'package:flutter/foundation.dart' show kIsWeb;
import 'package:ridy_driver/core/graphql/fragments/coordinate.extensions.dart';
import 'turn_by_turn_navigation_screen.dart';
import '../overlay/next_ride_overlay.dart';
// ignore_for_file: use_build_context_synchronously

import 'package:ridy_driver/core/graphql/schema.gql.dart';
import 'package:ridy_driver/config/env.dart';
import 'package:ridy_driver/core/blocs/auth_bloc.dart';
import 'package:ridy_driver/features/home/domain/repositories/home_repository.dart';
import 'package:flutter_common/core/color_palette/color_palette.dart';
import 'package:ridy_driver/core/presentation/app_drawer.dart';
import 'package:ridy_driver/features/home/presentation/blocs/home.bloc.dart';
import 'package:ridy_driver/core/services/ride_overlay_service.dart';
import 'package:ridy_driver/config/locator/locator.dart';
import 'dart:convert';
import 'dart:async';
import 'package:flutter_overlay_window/flutter_overlay_window.dart';
import 'package:android_intent_plus/android_intent.dart';
import 'package:ridy_driver/features/home/presentation/components/driver_search_radius_button_new.dart';
import 'package:ridy_driver/features/home/presentation/components/home_my_location_button.dart';
import 'package:ridy_driver/features/home/presentation/components/map_view.dart';
import 'package:ridy_driver/features/home/presentation/components/top_nav_bar.dart';
import 'package:ridy_driver/features/home/presentation/components/today_earnings_bar.dart';
import 'package:ridy_driver/features/home/presentation/screens/mobile_layout_delegate.dart';
import 'package:ridy_driver/features/home/presentation/screens/sheets/active_order_sheet.dart';
import 'package:ridy_driver/features/home/presentation/screens/sheets/chat_sheet.dart';
import 'package:ridy_driver/features/home/presentation/screens/sheets/online_offline_sheet.dart';
import 'package:ridy_driver/features/home/presentation/screens/sheets/order_summary.dart';
import 'package:flutter/material.dart';
import 'package:flutter_bloc/flutter_bloc.dart';
import 'package:flutter_common/core/theme/animation_duration.dart';
import 'package:generic_map/generic_map.dart';

import 'package:ridy_driver/features/earnings/presentation/screens/earnings_screen.dart';
import 'package:ridy_driver/features/profile/presentation/screens/profile_screen.dart';
import 'package:ridy_driver/features/ride_history/presentation/screens/ride_history_screen.dart';

import 'sheets/order_requests_pageview.dart';
import 'package:ridy_driver/features/wallet/presentation/screens/wallet_screen.dart';

class SelectedTabNotifier extends ValueNotifier<int> {
  static final SelectedTabNotifier instance = SelectedTabNotifier._();
  SelectedTabNotifier._() : super(0);

  final List<int> _history = [];

  void select(int index) {
    if (index == value) return;
    _history.add(value);
    value = index;
  }

  void goBack() {
    value = _history.isNotEmpty ? _history.removeLast() : 0;
  }

  void goToHome() {
    _history.clear();
    value = 0;
  }
}

class HomeScreenMobile extends StatefulWidget {
  const HomeScreenMobile({super.key});

  @override
  State<HomeScreenMobile> createState() => _HomeScreenMobileState();
}

class _HomeScreenMobileState extends State<HomeScreenMobile> {
  bool _mapFull = false;
  final GlobalKey<ScaffoldState> scaffoldKey = GlobalKey<ScaffoldState>();
  MapViewController? controller;

  StreamSubscription? _overlayActionSub;

  @override
  void initState() {
    super.initState();
    SelectedTabNotifier.instance.addListener(_onTabChanged);
    _initializeRideOverlay();
    AppLifecycleListener(
      onHide: () => _initializeRideOverlay(),
      onShow: () => RideOverlayService.closeOverlay(),
    );
    _overlayActionSub = FlutterOverlayWindow.overlayListener.listen((event) {
      try {
        debugPrint("R39_MAIN_GOT $event");
        final data = jsonDecode(event.toString());
        if (data is Map && data["action"] == "open_app") {
          _bringAppToForeground();
        } else if (data is Map && data["action"] == "accept") {
          final requests = locator<HomeBloc>().state.orderRequests;
          if (requests.isNotEmpty) {
            locator<HomeBloc>().onAcceptOrder(requests.first);
          }
          _bringAppToForeground();
          } else if (data is Map && data["action"] == "reject") {
            final requests = locator<HomeBloc>().state.orderRequests;
            debugPrint("R39_REJECT requests=${requests.length}");
            if (requests.isNotEmpty) {
              locator<HomeRepository>().rejectOrderRequest(requestId: requests.first.id);
            }
          }
      } catch (_) {}
    });
  }

  Future<void> _initializeRideOverlay() async {
    await RideOverlayService.requestPermission();

    if (!mounted) return;

    final state = locator<HomeBloc>().state;

    if (state.driverStatus != HomeStateDriverStatus.online) {
      return;
    }

    if (state.orderRequests.isNotEmpty) {
      final request = state.orderRequests.first;
      String? pickupAddress;
      String? dropoffAddress;
      for (final wp in request.waypoints) {
        if (wp.role == Enum$WaypointRole.Pickup) {
          pickupAddress = wp.address;
        } else if (wp.role == Enum$WaypointRole.Dropoff) {
          dropoffAddress = wp.address;
        }
      }

      await RideOverlayService.showOrderScreen(
        orderId: request.id,
        token: locator<AuthBloc>().state.jwtToken,
        gqlUrl: Env.gqlEndpoint,
        serviceName: request.serviceName,
        fare: request.fareEstimate.toStringAsFixed(0),
        distance: '${(request.distance / 1000).toStringAsFixed(1)} km',
        duration: '${(request.duration / 60).ceil()} min',
        pickupAddress: pickupAddress,
        dropoffAddress: dropoffAddress,
        driverLat: state.driverLocation?.lat,
        driverLng: state.driverLocation?.lng,
        pickupLat: request.waypoints
            .where((w) => w.role == Enum$WaypointRole.Pickup)
            .map((w) => w.location.lat)
            .firstOrNull,
        pickupLng: request.waypoints
            .where((w) => w.role == Enum$WaypointRole.Pickup)
            .map((w) => w.location.lng)
            .firstOrNull,
      );
    } else {
      await RideOverlayService.showBubble();
    }
  }

  void _bringAppToForeground() {
    const intent = AndroidIntent(
      action: 'android.intent.action.MAIN',
      category: 'android.intent.category.LAUNCHER',
      package: 'com.route39.pilot',
      componentName: 'com.ridy.taxi.driver_flutter.MainActivity',
      flags: [268435456, 131072],
    );
    debugPrint('R39_BRING_FG called');
    intent.launch().catchError((e) => debugPrint('R39_BRING_FG_ERROR: $e'));
  }

  @override
  void dispose() {
    SelectedTabNotifier.instance.removeListener(_onTabChanged);
    _overlayActionSub?.cancel();
    super.dispose();
  }

  void _onTabChanged() {
    if (mounted) setState(() {});
  }

  int get _selectedTab => SelectedTabNotifier.instance.value;

  @override
  Widget build(BuildContext context) {
    return BlocListener<HomeBloc, HomeState>(
      listenWhen: (previous, current) =>
          previous.orderRequests.firstOrNull?.id != current.orderRequests.firstOrNull?.id ||
          previous.driverStatus != current.driverStatus,
      listener: (context, state) {
        if (state.driverStatus != HomeStateDriverStatus.online &&
            state.driverStatus != HomeStateDriverStatus.onTrip) {
          RideOverlayService.closeOverlay();
        } else if (state.orderRequests.isNotEmpty) {
          final request = state.orderRequests.first;
          RideOverlayService.showOrderScreen(
            orderId: request.id,
            token: locator<AuthBloc>().state.jwtToken,
            gqlUrl: Env.gqlEndpoint,
            serviceName: state.driverStatus == HomeStateDriverStatus.onTrip
                ? 'NEXT RIDE • ${request.serviceName}'
                : request.serviceName,
            fare: request.fareEstimate.toStringAsFixed(0),
            distance: '${(request.distance / 1000).toStringAsFixed(1)} km',
            duration: '${(request.duration / 60).ceil()} min',
            pickupAddress: request.waypoints
                .where((w) => w.role == Enum$WaypointRole.Pickup)
                .map((w) => w.address)
                .firstOrNull,
            dropoffAddress: request.waypoints
                .where((w) => w.role == Enum$WaypointRole.Dropoff)
                .map((w) => w.address)
                .firstOrNull,
            driverLat: state.driverLocation?.lat,
            driverLng: state.driverLocation?.lng,
            pickupLat: request.waypoints
                .where((w) => w.role == Enum$WaypointRole.Pickup)
                .map((w) => w.location.lat)
                .firstOrNull,
            pickupLng: request.waypoints
                .where((w) => w.role == Enum$WaypointRole.Pickup)
                .map((w) => w.location.lng)
                .firstOrNull,
          );
        } else {
          RideOverlayService.showBubble();
        }
      },
      child: PopScope(
        canPop: _selectedTab == 0,
        onPopInvokedWithResult: (didPop, result) {
          if (!didPop) {
            SelectedTabNotifier.instance.goBack();
          }
        },
        child: Scaffold(
        key: scaffoldKey,
        drawer: AppDrawer(showHeader: false, scaffoldKey: scaffoldKey),
        extendBody: true,
        bottomNavigationBar: SafeArea(
          child: Container(
            height: 60,
            decoration: const BoxDecoration(
              color: Colors.white,
              boxShadow: [
                BoxShadow(
                  color: Color(0x1A000000),
                  blurRadius: 8,
                  offset: Offset(0, -2),
                ),
              ],
            ),
            child: Row(
              mainAxisAlignment: MainAxisAlignment.spaceEvenly,
              children: [
                _navBarItem(
                  icon: Icons.home,
                  label: 'Home',
                  isSelected: _selectedTab == 0,
                  onTap: () => SelectedTabNotifier.instance.select(0),
                ),
                _navBarItem(
                  icon: Icons.bar_chart,
                  label: 'Earnings',
                  isSelected: _selectedTab == 1,
                  onTap: () => SelectedTabNotifier.instance.select(1),
                ),
                _navBarItem(
                  icon: Icons.receipt_long,
                  label: 'Orders',
                  isSelected: _selectedTab == 2,
                  onTap: () => SelectedTabNotifier.instance.select(2),
                ),
                _navBarItem(
                  icon: Icons.account_balance_wallet,
                  label: 'Wallet',
                  isSelected: _selectedTab == 3,
                  onTap: () => SelectedTabNotifier.instance.select(3),
                ),
                _navBarItem(
                  icon: Icons.person,
                  label: 'Profile',
                  isSelected: _selectedTab == 4,
                  onTap: () => SelectedTabNotifier.instance.select(4),
                ),
              ],
            ),
          ),
        ),
        body: Column(
          children: [
            Column(
              mainAxisSize: MainAxisSize.min,
              children: [
                const TopNavBar(),
                BlocBuilder<HomeBloc, HomeState>(
                  buildWhen: (previous, current) =>
                      previous.driverStatus != current.driverStatus,
                  builder: (context, state) {
                    if (_selectedTab != 0 ||
                        state.driverStatus == HomeStateDriverStatus.onTrip) {
                      return const SizedBox.shrink();
                    }
                    return const TodayEarningsBar();
                  },
                ),
              ],
            ),
            Expanded(
              child: IndexedStack(
                index: _selectedTab,
                children: [
                  Stack(
                    children: [
                      _buildHomeContent(),
                      BlocBuilder<HomeBloc, HomeState>(
                        buildWhen: (p, c) =>
                            p.driverStatus != c.driverStatus || p.orderRequests != c.orderRequests,
                        builder: (context, state) =>
                            state.driverStatus == HomeStateDriverStatus.onTrip && state.orderRequests.isNotEmpty
                                ? NextRideOverlay(request: state.orderRequests.first)
                                : const SizedBox.shrink(),
                      ),
                      BlocBuilder<HomeBloc, HomeState>(
                        buildWhen: (p, c) =>
                            p.activeOrders != c.activeOrders ||
                            p.currentOrderId != c.currentOrderId ||
                            p.orderRequests != c.orderRequests,
                        builder: (context, state) {
                          final cur = state.currentOrder;
                          final next = state.activeOrders.where((e) => e.id != cur?.id).firstOrNull;
                          if (state.driverStatus != HomeStateDriverStatus.onTrip ||
                              next == null || state.orderRequests.isNotEmpty) {
                            return const SizedBox.shrink();
                          }
                          final places = next.waypoints.toPlaces as List;
                          final pickup = places.isEmpty ? '-' : ((places.first as dynamic)?.address ?? '-').toString();
                          return Align(
                            alignment: Alignment.topCenter,
                            child: Container(
                              margin: const EdgeInsets.fromLTRB(12, 12, 12, 0),
                              padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 10),
                              decoration: BoxDecoration(
                                color: Colors.orange.shade700,
                                borderRadius: BorderRadius.circular(12),
                                boxShadow: const [BoxShadow(color: Color(0x33000000), blurRadius: 8)],
                              ),
                              child: Row(
                                children: [
                                  const Icon(Icons.notifications_active, color: Colors.white, size: 18),
                                  const SizedBox(width: 8),
                                  Expanded(
                                    child: Text(
                                      'NEXT RIDE • Pickup: $pickup',
                                      maxLines: 2,
                                      overflow: TextOverflow.ellipsis,
                                      style: const TextStyle(color: Colors.white, fontWeight: FontWeight.w700),
                                    ),
                                  ),
                                ],
                              ),
                            ),
                          );
                        },
                      ),
                    ],
                  ),
                  const EarningsScreen(),
                  const RideHistoryScreen(),
                  const WalletScreen(),
                  const ProfileScreen(),
                ],
              ),
            ),
          ],
        ),
      ),
      ),
    );
  }

  Widget _buildHomeContent() {
    return BlocBuilder<HomeBloc, HomeState>(
      buildWhen: (previous, current) {
        final result =
            previous.orderRequests.length != current.orderRequests.length ||
            previous.activeOrders.length != current.activeOrders.length ||
            previous.currentOrderId != current.currentOrderId ||
            previous.currentOrder?.id != current.currentOrder?.id ||
            previous.currentOrder?.status != current.currentOrder?.status ||
            previous.driverStatus != current.driverStatus ||
            previous.page != current.page ||
            previous.acceptOrderReponse != current.acceptOrderReponse;

        debugPrint(
          '[ACCEPT-DEBUG] OUTER buildWhen at ${DateTime.now()}: '
          'prev.activeOrders=${previous.activeOrders.length}, '
          'cur.activeOrders=${current.activeOrders.length}, '
          'prev.currentOrderId=${previous.currentOrderId}, '
          'cur.currentOrderId=${current.currentOrderId}, '
          'prev.driverStatus=${previous.driverStatus}, '
          'cur.driverStatus=${current.driverStatus}, '
          'rebuild=$result',
        );

        return result;
      },
      builder: (context, state) {
        debugPrint(
          '[ACCEPT-DEBUG] OUTER builder RAN at ${DateTime.now()}, '
          'driverStatus=${state.driverStatus}, '
          'activeOrders=${state.activeOrders.length}, '
          'currentOrderId=${state.currentOrderId}, '
          'orderStatus=${state.currentOrder?.status}',
        );
        return CustomMultiChildLayout(
          delegate: MobileLayoutDelegate(
            isMapFull: state.orderRequests.isNotEmpty || _mapFull,
          ),
          children: [
            LayoutId(
              id: MobileLayoutDelegate.mapLayoutId,
              child: BlocBuilder<HomeBloc, HomeState>(
                buildWhen: (previous, current) =>
                    previous.driverStatus != current.driverStatus,
                builder: (context, state) {
                  if (state.driverStatus == HomeStateDriverStatus.offline) {
                    return Container(color: Colors.white);
                  }
                  return const HomeMapView();
                },
              ),
            ),
            LayoutId(
              id: MobileLayoutDelegate.navbarId,
              child: const SizedBox.shrink(),
            ),
            LayoutId(
              id: MobileLayoutDelegate.cardLayoutId,
              child: BlocBuilder<HomeBloc, HomeState>(
                builder: (context, state) {
                  final order = state.currentOrder;
                  debugPrint(
                    '[ACCEPT-DEBUG] INNER builder RAN at ${DateTime.now()}, driverStatus=${state.driverStatus}, order?.status=${order?.status}, page=${state.page}',
                  );
                  return AnimatedSwitcher(
                    duration: AnimationDuration.pageStateTransitionMobile,
                    child: switch (state.driverStatus) {
                      HomeStateDriverStatus.accessDenied => const Text(
                        'access denied',
                      ),
                      HomeStateDriverStatus.initial => const SizedBox(),
                      HomeStateDriverStatus.loading => const SizedBox(),
                      HomeStateDriverStatus.online =>
                        state.orderRequests.isEmpty
                            ? OnlineOfflineSheet(state: state)
                            : OrderRequestsPageView(
                                requests: state.orderRequests,
                              ),
                      HomeStateDriverStatus.offline => OnlineOfflineSheet(
                        state: state,
                      ),
                      HomeStateDriverStatus.onTrip => switch (order?.status) {
                        Enum$OrderStatus.WaitingForPostPay => OrderSummary(
                          order: order!,
                        ),
                        _ => switch (state.page) {
                          OnTripPage.overview => _mapFull ? _collapsedTripBar() : ActiveOrderSheet(),
                          OnTripPage.chat => ChatSheet(),
                        },
                      },
                    },
                  );
                },
              ),
            ),
            LayoutId(
              id: MobileLayoutDelegate.navigateButtonId,
              child: (state.driverStatus == HomeStateDriverStatus.onTrip && state.currentOrder?.status != Enum$OrderStatus.WaitingForPostPay && state.currentOrder?.status != Enum$OrderStatus.Finished) ? Column(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.end, children: [FloatingActionButton.extended(heroTag: 'navGo', onPressed: () { if (kIsWeb) return; final place = state.currentOrder?.nextDestination?.location.toPlace; if (place == null) return; Navigator.of(context).push(MaterialPageRoute(builder: (_) => TurnByTurnNavigationScreen(place: place))); }, icon: const Icon(Icons.navigation), label: const Text('Navigate')), const SizedBox(height: 12), FloatingActionButton.small(heroTag: 'mapFull', onPressed: () => setState(() => _mapFull = !_mapFull), child: Icon(_mapFull ? Icons.fullscreen_exit : Icons.fullscreen))]) : const SizedBox.shrink(),
            ),
            LayoutId(
              id: MobileLayoutDelegate.searchRadiusButtonId,
              child: const DriverSearchRadiusButtonNew(),
            ),
            LayoutId(
              id: MobileLayoutDelegate.myLocationButtonId,
              child: const HomeMyLocationButton(),
            ),
          ],
        );
      },
    );
  }

  Widget _collapsedTripBar() {
    return SizedBox(width: double.infinity, child: Material(
      elevation: 8,
      borderRadius: const BorderRadius.vertical(top: Radius.circular(20)),
      child: InkWell(
        onTap: () => setState(() => _mapFull = false),
        child: const SafeArea(top: false, child: Padding(
          padding: EdgeInsets.symmetric(vertical: 16),
          child: Row(mainAxisAlignment: MainAxisAlignment.center, children: [
            Icon(Icons.keyboard_arrow_up), SizedBox(width: 8),
            Text('Show trip details', style: TextStyle(fontWeight: FontWeight.w600)),
          ]),
        )),
      ),
    ));
  }

  Widget _navBarItem({
    required IconData icon,
    required String label,
    required bool isSelected,
    required VoidCallback onTap,
  }) {
    return InkWell(
      onTap: onTap,
      child: Column(
        mainAxisAlignment: MainAxisAlignment.center,
        children: [
          Icon(icon, color: isSelected ? ColorPalette.primary40 : Colors.grey),
          Text(
            label,
            style: TextStyle(
              color: isSelected ? ColorPalette.primary40 : Colors.grey,
              fontSize: 12,
            ),
          ),
        ],
      ),
    );
  }
}
