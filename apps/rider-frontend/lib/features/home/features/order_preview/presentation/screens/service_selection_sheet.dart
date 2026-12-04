import 'package:ridy/features/home/features/welcome/presentation/premium_notifier.dart';
import 'package:collection/collection.dart';
import 'package:cached_network_image/cached_network_image.dart';
//import 'package:latlong2/latlong.dart';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_bloc/flutter_bloc.dart';
import 'package:ionicons/ionicons.dart';
import 'package:intl/intl.dart' show DateFormat;
import 'package:flutter_common/core/color_palette/color_palette.dart';
import 'package:flutter_common/core/extensions/extensions.dart' as fc_ext;
import 'package:ridy/config/locator/locator.dart';
import 'package:flutter_common/core/entities/payment_method_union.dart';
import 'package:flutter_common/core/enums/payment_mode.dart';
import 'package:ridy/core/entities/place.prod.dart';
import 'package:ridy/features/profile/presentation/blocs/profile.bloc.dart';
import 'package:api_response/api_response.dart';
import 'package:generic_map/generic_map.dart';
import 'package:ridy/core/blocs/home.bloc.dart';
import 'package:ridy/core/blocs/location.bloc.dart';
import 'package:ridy/core/extensions/extensions.dart';
import 'package:flutter_common/core/presentation/buttons/app_back_button.dart';
import 'package:flutter_common/core/presentation/app_card_sheet.dart';
import 'package:flutter_common/core/presentation/buttons/app_primary_button.dart';
import 'package:flutter_common/core/presentation/card_handle.dart';
import 'package:ridy/core/graphql/fragments/ride_option.fragment.graphql.dart';
import 'package:ridy/core/graphql/fragments/service_category.fragment.graphql.dart';
//import 'package:ridy/core/graphql/documents/get_route_distance.graphql.dart';
import 'package:ridy/core/graphql/schema.gql.dart';
import 'package:ridy/core/graphql/fragments/point.extensions.dart';
import 'package:ridy/core/repositories/order_repository.dart';
import 'package:ridy/features/home/features/apply_coupon/presentation/dialogs/enter_coupon_dialog.dart';
import 'package:graphql/client.dart' show QueryOptions, FetchPolicy, gql;
import 'package:ridy/core/datasources/graphql_datasource.dart';

import '../dialogs/reserve_time_dialog.dart';
import '../dialogs/ride_preferences_dialog.dart';

class _AvailableCoupon {
  final String title;
  final String code;
  final double discountFlat;
  final double discountPercent;
  final bool isFirstRide;
  final DateTime? expiresAt;

  const _AvailableCoupon({
    required this.title,
    required this.code,
    required this.discountFlat,
    required this.discountPercent,
    required this.isFirstRide,
    this.expiresAt,
  });
  factory _AvailableCoupon.fromJson(Map<String, dynamic> json) => _AvailableCoupon(
        title: (json['title'] ?? '') as String,
        code: (json['code'] ?? '') as String,
        discountFlat: ((json['discountFlat'] ?? 0) as num).toDouble(),
        discountPercent: ((json['discountPercent'] ?? 0) as num).toDouble(),
        isFirstRide: json['isFirstRide'] == true,
        expiresAt: json['expireAt'] == null
            ? null
            : DateTime.tryParse(json['expireAt'] as String),
      );

  /// Short discount text for the popup card, e.g. "₹20" or "30%".
  String get discountShort {
    String n(double v) => v == v.roundToDouble() ? v.toStringAsFixed(0) : v.toStringAsFixed(2);
    final parts = <String>[
      if (discountFlat > 0) '\u20B9${n(discountFlat)}',
      if (discountPercent > 0) '${n(discountPercent)}%',
    ];
    return parts.join(' + ');
  }

  /// null when the coupon has no expiry (lifetime coupons are stored with year 2099).
  String? get expiryText {
    final d = expiresAt;
    if (d == null || d.year >= 2099) return null;
    return 'Expires ${DateFormat('dd MMM yyyy, hh:mm a').format(d.toLocal())}';
  }

  /// e.g. "₹100": the ride amount above which this coupon applies.
  String get minimumRideAmountText {
    String n(double v) => v == v.roundToDouble() ? v.toStringAsFixed(0) : v.toStringAsFixed(2);
    final min = discountPercent >= 100
        ? 0.0
        : discountFlat / (1 - discountPercent / 100);
    return '\u20B9${n(min)}';
  }

  String get discountLabel {
    String n(double v) => v == v.roundToDouble() ? v.toStringAsFixed(0) : v.toStringAsFixed(2);
    final parts = <String>[
      if (discountFlat > 0) '\u20B9${n(discountFlat)}',
      if (discountPercent > 0) '${n(discountPercent)}%',
    ];
    return parts.isEmpty ? '' : '${parts.join(' + ')} discount';
  }
}

class ServicesSelectionSheet extends StatefulWidget {
  final List<PaymentMethodUnion> paymentMethods;
  final List<Fragment$ServiceCategory> serviceCategories;
  final double walletCredit;
  final String currency;

  const ServicesSelectionSheet({
    super.key,
    required this.paymentMethods,
    required this.serviceCategories,
    required this.walletCredit,
    required this.currency,
  });

  @override
  State<ServicesSelectionSheet> createState() => _ServicesSelectionSheetState();
}

class _ServicesSelectionSheetState extends State<ServicesSelectionSheet> {
  final homeBloc = locator<HomeBloc>();
  final couponController = TextEditingController();
  late final DateTime _weekStart;

  // Coupons this rider can still use right now. The coupon field is shown
  // only when there is at least one.
  List<_AvailableCoupon> _availableCoupons = [];
  bool get _couponAvailable => _availableCoupons.isNotEmpty;

  Future<void> _loadCouponAvailability() async {
    try {
      final res = await locator<GraphqlDatasource>().query<List<_AvailableCoupon>>(
        QueryOptions<List<_AvailableCoupon>>(
          document: gql(r'''
            query AvailableCoupons {
              availableCoupons {
                id
                title
                code
                discountFlat
                discountPercent
                isFirstRide
                expireAt
              }
            }
          '''),
          fetchPolicy: FetchPolicy.networkOnly,
          parserFn: (data) => (data['availableCoupons'] as List)
              .map((e) => _AvailableCoupon.fromJson(Map<String, dynamic>.from(e as Map)))
              .toList(),
        ),
      );
      if (!mounted) return;
      setState(() => _availableCoupons = res.data ?? []);
      // Pre-fill the first-ride coupon code (read from the server, not hardcoded).
      final firstRide = _availableCoupons.where((c) => c.isFirstRide).firstOrNull;
      if (firstRide != null && couponController.text.trim().isEmpty) {
        couponController.text = firstRide.code;
      }
    } catch (_) {
      // If the check fails, keep the coupon field hidden.
    }
  }
  int _selectedDayIndex = DateTime.now().weekday - 1;
  bool _showFareBreakdown = false;

  // Book for someone (UI only for now, backend integration pending)
  bool _bookForSomeone = false;
  final TextEditingController _recipientPhoneController = TextEditingController();

  final TextEditingController _recipientNameController = TextEditingController();
  bool _sendOtpToPassenger = true;

  bool get _isRecipientValid =>
      !_bookForSomeone ||
      (_recipientNameController.text.trim().isNotEmpty &&
          RegExp(r'^[6-9]\d{9}$').hasMatch(_recipientPhoneController.text.trim()));

  final Map<String, Future<double?>> _routeDistanceCache = {};

  // Same-city restriction: pickup and drop-off must be in the same city
  bool _sameCity = true;
  String _sameCityKey = '';

  void _ensureSameCityCheck(List<Place?> waypoints) {
    final points = waypoints.whereType<Place>().toList();
    final key = points
        .map((p) =>
            '${p.latLng.latitude.toStringAsFixed(6)},${p.latLng.longitude.toStringAsFixed(6)}')
        .join('|');
    if (key == _sameCityKey) return;
    _sameCityKey = key;
    if (points.length < 2) {
      _sameCity = true;
      return;
    }
    waypointsInSameCity(points).then((ok) {
      if (mounted && _sameCityKey == key) {
        setState(() => _sameCity = ok);
      }
    });
  }

  static const _dayLabels = ['MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT', 'SUN'];

  @override
  void initState() {
    super.initState();
    locator<ProfileBloc>().fetchProfileAggregationsInfo();
    _loadCouponAvailability();
    final now = DateTime.now();
    _weekStart = now.subtract(Duration(days: now.weekday - 1));
    if (homeBloc.state.selectedPaymentMethod == null) {
      homeBloc.onPaymentMethodSelected(const PaymentMethod$Cash());
    }
  }

  @override
  void dispose() {
    couponController.dispose();
    _recipientPhoneController.dispose();
    _recipientNameController.dispose();
    super.dispose();
  }

  Future<double?> _getRouteDistance(
    Place? pickup,
    Place? dropoff,
  ) {
    if (pickup == null || dropoff == null) {
      return Future.value(null);
    }

    final key =
        '${pickup.latLng.latitude.toStringAsFixed(6)},'
        '${pickup.latLng.longitude.toStringAsFixed(6)}-'
        '${dropoff.latLng.latitude.toStringAsFixed(6)},'
        '${dropoff.latLng.longitude.toStringAsFixed(6)}';

    return _routeDistanceCache.putIfAbsent(
      key,
      () async {
        final response = await locator<OrderRepository>().getRouteDistance(
          args: Input$GetRouteDistanceInput(
            points: [
              pickup.latLng.toPointInput,
              dropoff.latLng.toPointInput,
            ],
          ),
        );

        if (!response.isLoaded || response.data == null) {
          return null;
        }

        return response.data!.getRouteDistance.distance;
      },
    );
  }

  @override
  Widget build(BuildContext context) {
    return AppCardSheet(
      isFullScreen: true,
      child: BlocBuilder<HomeBloc, HomeState>(
        builder: (context, state) {
          final selectedCategory = widget.serviceCategories.firstWhereOrNull((c) => c.id == state.selectedServiceCategory?.id) ??
    widget.serviceCategories.firstWhereOrNull(
      (category) {
        final categoryKey = category.name
            .trim()
            .toLowerCase()
            .replaceAll(RegExp(r'[\s-]+'), '');

        final desiredCategoryKey =
            state.orderType == Enum$TaxiOrderType.ParcelDelivery
                ? 'cargo'
                : 'passengerauto';

        return categoryKey == desiredCategoryKey;
      },
    ) ??
    widget.serviceCategories.firstOrNull;

final dynamic selectedService = (selectedCategory?.services.any((x) => x.id == state.selectedService?.id) ?? false)
    ? state.selectedService
    : selectedCategory?.services.firstOrNull;

final pickup =
    state.waypoints.firstOrNull ??
    locator<LocationCubit>().state.place;

final dropoff =
    state.waypoints.length > 1
        ? state.waypoints.last
        : null;
          _ensureSameCityCheck(state.waypoints);
          return SizedBox.expand(
            child: SafeArea(
            top: false,
            child: Column(
                mainAxisSize: MainAxisSize.min,
                children: [
                  const SizedBox(height: 8),
                  Flexible(
                    child: SingleChildScrollView(
                      padding: const EdgeInsets.symmetric(horizontal: 16),
                      child: Column(
                        mainAxisSize: MainAxisSize.min,
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          const SizedBox(height: 8),
                          _buildBookingSummaryHero(context),
                          const SizedBox(height: 20),
                          _buildDateStrip(context),
                          const SizedBox(height: 20),
_buildVehicleList(context, state, selectedService),                          const SizedBox(height: 16),
                          _buildRouteSection(context, pickup, dropoff),
                          const SizedBox(height: 16),
                          _buildRidePreferencesRow(context, state, selectedService, pickup, dropoff),
                          const SizedBox(height: 10),
                          if (_couponAvailable)
                            _buildCouponBox(context, state.waypoints),
                          _buildAppliedCouponCard(state, selectedService),
                          const SizedBox(height: 16),
                          _buildBookingForSection(context),
                        ],
                      ),
                    ),
                  ),
                  if (MediaQuery.of(context).viewInsets.bottom == 0)
                  Container(
                    height: 16,
                    decoration: BoxDecoration(
                      boxShadow: [
                        BoxShadow(
                          color: Colors.black.withValues(alpha: 0.02),
                          blurRadius: 10,
                          offset: const Offset(0, -5),
                        )
                      ],
                      color: ColorPalette.neutralVariant99,
                    ),
                  ),
                  if (MediaQuery.of(context).viewInsets.bottom == 0)
                  Padding(
                    padding: const EdgeInsets.symmetric(horizontal: 16),
                    child: Column(
                      mainAxisSize: MainAxisSize.min,
                      children: [
                        if (!_sameCity)
                          Container(
                            width: double.infinity,
                            margin: const EdgeInsets.only(bottom: 12),
                            padding: const EdgeInsets.all(12),
                            decoration: BoxDecoration(
                              color: const Color(0xFFFFF1F0),
                              borderRadius: BorderRadius.circular(12),
                              border: Border.all(color: Colors.red),
                            ),
                            child: const Row(
                              children: [
                                Icon(Icons.info_outline,
                                    color: Colors.red, size: 20),
                                SizedBox(width: 8),
                                Expanded(
                                  child: Text(
                                    'Pickup and drop location should be in the same city.',
                                    style: TextStyle(
                                      color: Colors.red,
                                      fontWeight: FontWeight.w600,
                                    ),
                                  ),
                                ),
                              ],
                            ),
                          ),
                        const SizedBox(height: 4),
                        _buildTotalRow(context, state, selectedService),
                        const SizedBox(height: 16),
                        Row(
                          children: [
                            if (!_bookForSomeone) ...[
                            AppPrimaryButton(
                              isDisabled: !state.canSubmitOrder || !_sameCity || !_isRecipientValid,
                              color: PrimaryButtonColor.error,
                              onPressed: () async {
                                final result = await showDialog<DateTime>(
                                  context: context,
                                  useSafeArea: false,
                                  builder: (context) =>
                                      const ReserveTimeDialog(),
                                );
                                if (result != null) {
                                  homeBloc.add(
                                    HomeEvent.submitOrder(
                                      selectedDateTime: result,
                                    ),
                                  );
                                }
                              },
                              child: const Icon(
                                Ionicons.calendar,
                                color: Colors.white,
                              ),
                            ),
                            const SizedBox(width: 16),
                            ],
                            Expanded(
                              child: AppPrimaryButton(
                                isDisabled: !state.canSubmitOrder || !_sameCity || !_isRecipientValid,
                                color: PrimaryButtonColor.error,
                                onPressed: () {
                                  homeBloc.add(
                                    HomeEvent.submitOrder(
                                      selectedDateTime: null,
                                      passengerName: _bookForSomeone
                                          ? _recipientNameController.text.trim()
                                          : null,
                                      passengerMobileNumber: _bookForSomeone
                                          ? '+91${_recipientPhoneController.text.trim()}'
                                          : null,
                                      sendOtpToPassenger: _bookForSomeone,
                                    ),
                                  );
                                },
                                child: Row(
                                  mainAxisAlignment: MainAxisAlignment.center,
                                  children: [
                                    Text(_bookForSomeone ? 'Confirm booking' : context.translate.bookNow),
                                    const SizedBox(width: 8),
                                    const Icon(Icons.arrow_forward, size: 18, color: Colors.white),
                                  ],
                                ),
                              ),
                            ),
                          ],
                        ),
                      ],
                    ),
                  )
                ],
              ),
            ),
          );
        },
      ),
    );
  }

  Widget _buildVehicleList(BuildContext context, HomeState state, dynamic selectedService) {
    final catId = selectedCategoryIdNotifier.value;
    final picked = widget.serviceCategories.where((c) => catId == null || c.id == catId).toList();
    final useCats = picked.isEmpty ? widget.serviceCategories : picked;
    final tiles = [
      for (final c in useCats)
        for (final sv in c.services) (c, sv),
    ];
    if (tiles.isEmpty) return const SizedBox.shrink();
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Text('Choose a ride', style: Theme.of(context).textTheme.titleMedium?.copyWith(fontWeight: FontWeight.bold)),
        const SizedBox(height: 10),
        for (final t in tiles) _buildVehicleTile(context, t.$1, t.$2, selectedService?.id == t.$2.id),
      ],
    );
  }

  Widget _buildVehicleTile(BuildContext context, dynamic category, dynamic service, bool selected) {
    final cost = ((service.cost ?? 0) as num).toDouble();
    final gst = cost * ((service.gstPercent ?? 0) as num).toDouble() / 100;
    final platform = ((service.platformFee ?? 0) as num).toDouble();
    final total = cost + gst + platform;
    final isCargo = (category.name as String).toLowerCase().contains('cargo');
    final fallback = isCargo ? 'assets/images/route39_cargo_icon.png' : 'assets/images/route39_auto_photo.png';
    final String? url = service.media?.address as String?;
    return GestureDetector(
      onTap: () {
        selectedServiceIdNotifier.value = service.id as String;
        final bloc = locator<HomeBloc>();
        bloc.add(HomeEvent.onServiceCategorySelected(serviceCategory: category));
        bloc.add(HomeEvent.onServiceSelected(service: service, value: true));
        // If a coupon is already applied, apply it to this vehicle too.
        _reapplyCouponFor(service.id as String);
      },
      child: Container(
        margin: const EdgeInsets.only(bottom: 10),
        padding: const EdgeInsets.all(12),
        decoration: BoxDecoration(
          color: selected ? const Color(0xFFFFF1F0) : Colors.white,
          borderRadius: BorderRadius.circular(12),
          border: Border.all(color: selected ? Colors.red : Colors.grey.shade300, width: selected ? 2 : 1),
        ),
        child: Row(children: [
          SizedBox(
            width: 56, height: 44,
            child: (url == null || url.isEmpty)
                ? Image.asset(fallback, fit: BoxFit.contain)
                : Image.network(url, fit: BoxFit.contain, errorBuilder: (_, __, ___) => Image.asset(fallback, fit: BoxFit.contain)),
          ),
          const SizedBox(width: 12),
          Expanded(child: Text(service.name as String, style: Theme.of(context).textTheme.titleSmall?.copyWith(fontWeight: FontWeight.w600))),
          Text('\u20B9${total.toStringAsFixed(0)}', style: Theme.of(context).textTheme.titleMedium?.copyWith(fontWeight: FontWeight.bold)),
        ]),
      ),
    );
  }

  Widget _buildBookingSummaryHero(BuildContext context) {
    return Container(
      width: double.infinity,
      padding: const EdgeInsets.all(20),
      decoration: BoxDecoration(
        color: Colors.red,
        borderRadius: BorderRadius.circular(16),
      ),
      child: Stack(
        children: [
          Positioned(
            top: 0,
            right: 0,
            child: Opacity(
              opacity: 0.35,
              child: Row(
                children: const [
                  Icon(Icons.location_on, color: Colors.white, size: 16),
                  SizedBox(width: 6),
                  Icon(Icons.location_on, color: Colors.white, size: 22),
                ],
              ),
            ),
          ),
          Positioned(
            top: 26,
            right: 30,
            child: Opacity(
              opacity: 0.35,
              child: Row(
                children: const [
                  Icon(Icons.location_on, color: Colors.white, size: 14),
                  SizedBox(width: 20),
                  Icon(Icons.location_on, color: Colors.white, size: 20),
                ],
              ),
            ),
          ),
          Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              if (context.responsive(false, xl: true))
                InkWell(
                  onTap: () => locator<HomeBloc>().add(HomeEvent.initializeWelcome(
                      pickupPoint: locator<HomeBloc>().state.waypoints.firstOrNull)),
                  child: const Padding(
                    padding: EdgeInsets.only(bottom: 8),
                    child: Icon(Icons.arrow_back, color: Colors.white),
                  ),
                ),
              Text(
                'Booking',
                style: context.titleLarge?.copyWith(color: Colors.white, fontWeight: FontWeight.bold),
              ),
              Text(
                'Summary',
                style: context.titleLarge?.copyWith(color: Colors.white, fontWeight: FontWeight.bold),
              ),
              const SizedBox(height: 6),
              Text(
                'Safe & Comfortable',
                style: context.bodyMedium?.copyWith(color: Colors.white70),
              ),
            ],
          ),
        ],
      ),
    );
  }

  Widget _buildDateStrip(BuildContext context) {
    return Row(
      mainAxisAlignment: MainAxisAlignment.spaceBetween,
      children: List.generate(7, (index) {
        final date = _weekStart.add(Duration(days: index));
        final isSelected = index == _selectedDayIndex;
        return GestureDetector(
          onTap: () => setState(() => _selectedDayIndex = index),
          child: Column(
            children: [
              Text(_dayLabels[index], style: context.bodySmall?.copyWith(color: ColorPalette.neutralVariant50)),
              const SizedBox(height: 6),
              Container(
                width: 32,
                height: 32,
                alignment: Alignment.center,
                decoration: isSelected
                    ? BoxDecoration(shape: BoxShape.circle, border: Border.all(color: Colors.red, width: 2))
                    : null,
                child: Text(
                  date.day.toString(),
                  style: context.labelLarge?.copyWith(
                    color: isSelected ? Colors.red : ColorPalette.neutral20,
                    fontWeight: isSelected ? FontWeight.bold : FontWeight.normal,
                  ),
                ),
              ),
            ],
          ),
        );
      }),
    );
  }

  Widget _buildServiceCard(BuildContext context, dynamic selectedService, String? categoryName) {
    final isCargo = locator<HomeBloc>().state.orderType != Enum$TaxiOrderType.Ride;
    final fallbackAsset = isCargo ? 'assets/images/route39_cargo_icon.png' : 'assets/images/route39_auto_photo.png';
    return Container(
      padding: const EdgeInsets.all(12),
      decoration: BoxDecoration(color: ColorPalette.neutralVariant99, borderRadius: BorderRadius.circular(12)),
      child: Row(
        children: [
          ClipRRect(
            borderRadius: BorderRadius.circular(8),
            child: (selectedService.media?.address == null || (selectedService.media.address as String).isEmpty)
                ? Image.asset(
                    fallbackAsset,
                    width: 56,
                    height: 56,
                    fit: BoxFit.cover,
                  )
                : CachedNetworkImage(
                    imageUrl: selectedService.media.address,
                    width: 56,
                    height: 56,
                    fit: BoxFit.cover,
                    fadeInDuration: Duration.zero,
                    fadeOutDuration: Duration.zero,
                    placeholder: (context, url) => Image.asset(
                      fallbackAsset,
                      width: 56,
                      height: 56,
                      fit: BoxFit.cover,
                    ),
                    errorWidget: (context, url, error) => Image.asset(
                      fallbackAsset,
                      width: 56,
                      height: 56,
                      fit: BoxFit.cover,
                    ),
                  ),
          ),
          const SizedBox(width: 12),
          Expanded(
            //child: Text(isCargo ? 'Route39 Cargo' : 'Route39 EV', style: context.titleMedium?.copyWith(fontWeight: FontWeight.bold)),
            child: Text(
    'Route39 ${locator<HomeBloc>().state.selectedService?.name ?? categoryName ?? ''}'.trim(),
    style: context.titleMedium?.copyWith(
      fontWeight: FontWeight.bold,
    ),
  ),
          ),
        ],
      ),
    );
  }

  Widget _buildRouteSection(BuildContext context, dynamic pickup, dynamic dropoff) {
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Text('ROUTE', style: context.bodySmall?.copyWith(color: Colors.red, fontWeight: FontWeight.bold)),
        const SizedBox(height: 8),
        Container(
          padding: const EdgeInsets.all(12),
          decoration: BoxDecoration(color: ColorPalette.neutralVariant99, borderRadius: BorderRadius.circular(12)),
          child: Column(
            children: [
              _buildRouteRow(context, _placeLabel(pickup)),
              const Divider(height: 20, color: ColorPalette.neutral95),
              _buildRouteRow(context, _placeLabel(dropoff)),
            ],
          ),
        ),
      ],
    );
  }

  String _formatAmount(double amount) {
    final formatted = amount.formatCurrency(widget.currency);
    return formatted.replaceFirst(widget.currency, '${widget.currency}: ');
  }

  String _placeLabel(dynamic place) {
    final title = place?.title as String?;
    if (title != null && title.trim().isNotEmpty) return title;
    final address = place?.address as String?;
    if (address != null && address.trim().isNotEmpty) return address;
    return '—';
  }

  Widget _buildRouteRow(BuildContext context, String label) {
    return Row(
      children: [
        const Icon(Icons.location_on, size: 18, color: ColorPalette.neutralVariant50),
        const SizedBox(width: 8),
        Expanded(child: Text(label, style: context.bodyMedium, maxLines: 1, overflow: TextOverflow.ellipsis)),
      ],
    );
  }

  Widget _buildRidePreferencesRow(BuildContext context, HomeState state, dynamic selectedService, dynamic pickup, dynamic dropoff) {
    final baseFare = ((selectedService?.cost ?? 0) as num).toDouble();
    final gstPercent = ((selectedService?.gstPercent ?? 0) as num).toDouble();
    final platformFee = ((selectedService?.platformFee ?? 0) as num).toDouble();
    final paymentGatewayFeePercent = ((selectedService?.paymentGatewayFee ?? 0) as num).toDouble();
    final cargoWaitingTimeMinutes = selectedService?.cargoWaitingTimeMinutes as int?;
    final isOnlinePayment = state.selectedPaymentMethod?.paymentMode == PaymentMode.paymentGateway ||
        state.selectedPaymentMethod?.paymentMode == PaymentMode.savedPaymentMethod;
    final gstAmount = baseFare * gstPercent / 100;
    final platformFeeAmount = platformFee;
    final paymentGatewayFeeAmount = isOnlinePayment ? baseFare * paymentGatewayFeePercent / 100 : 0.0;
    // final apiDistanceMeters = ((state.ridePreviewFareResponse.data?.getFares.distance ?? 0) as num).toDouble();
    // // The backend returns distance = 0 for flat/zone-priced services (it
    // // skips the routing API call for them). Fall back to a straight-line
    // // distance between the already-selected pickup/drop-off points so we
    // // never show "0.00 km" here.
    // final pickupLatLng = pickup?.latLng as LatLng?;
    // final dropoffLatLng = dropoff?.latLng as LatLng?;
    // final fallbackDistanceMeters = (pickupLatLng != null && dropoffLatLng != null)
    //     ? pickupLatLng.distanceTo(dropoffLatLng).toDouble()
    //     : 0.0;
    // final totalKm = (apiDistanceMeters > 0 ? apiDistanceMeters : fallbackDistanceMeters) / 1000;
    final routeDistanceFuture = _getRouteDistance(pickup, dropoff);
    return Container(
      padding: const EdgeInsets.symmetric(vertical: 14),
      decoration: BoxDecoration(color: ColorPalette.neutralVariant99, borderRadius: BorderRadius.circular(12)),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Row(
            mainAxisAlignment: MainAxisAlignment.spaceBetween,
            children: [
              const Text('SINGLE RIDE', style: TextStyle(fontWeight: FontWeight.bold)),
              TextButton.icon(
                style: TextButton.styleFrom(padding: EdgeInsets.zero),
                onPressed: () {
                  setState(() => _showFareBreakdown = !_showFareBreakdown);
                },
                icon: const Text('View Details', style: TextStyle(color: Colors.red)),
                label: Icon(
                  _showFareBreakdown ? Icons.keyboard_arrow_up : Icons.keyboard_arrow_down,
                  size: 16,
                  color: Colors.red,
                ),
              ),
            ],
          ),
            if (state.orderType == Enum$TaxiOrderType.ParcelDelivery &&
              cargoWaitingTimeMinutes != null) ...[
            const SizedBox(height: 4),
            Text(
              'Waiting charges apply after $cargoWaitingTimeMinutes minutes of waiting',
              style: context.bodySmall?.copyWith(color: ColorPalette.neutralVariant50),
            ),
          ],
          if (_showFareBreakdown) ...[
            const Divider(height: 20, color: ColorPalette.neutral95),
            Row(
              mainAxisAlignment: MainAxisAlignment.spaceBetween,
              children: [
                Text('Total Km', style: context.bodyMedium?.copyWith(color: ColorPalette.neutralVariant50)),
                FutureBuilder<double?>(
        future: routeDistanceFuture,
        builder: (context, snapshot) {
          if (snapshot.connectionState == ConnectionState.waiting) {
            return Text(
              'Calculating...',
              style: context.bodyMedium,
            );
          }

          final distanceMeters = snapshot.data;

          if (distanceMeters == null) {
            return Text(
              '-- km',
              style: context.bodyMedium,
            );
          }

          final totalKm = distanceMeters / 1000;

          return Text(
            '${totalKm.toStringAsFixed(2)} km',
            style: context.bodyMedium,
          );
        },
      ),
              ],
            ),
            const SizedBox(height: 8),
            Row(
              mainAxisAlignment: MainAxisAlignment.spaceBetween,
              children: [
                Text(
  state.orderType == Enum$TaxiOrderType.ParcelDelivery
      ? 'Cargo fare'
      : 'Km charges',
  style: context.bodyMedium?.copyWith(
    color: ColorPalette.neutralVariant50,
  ),
),

                Text(_formatAmount(baseFare), style: context.bodyMedium),
              ],
            ),
            const SizedBox(height: 8),
            Row(
              mainAxisAlignment: MainAxisAlignment.spaceBetween,
              children: [
                Text('GST $gstPercent%', style: context.bodyMedium?.copyWith(color: ColorPalette.neutralVariant50)),
                Text(_formatAmount(gstAmount), style: context.bodyMedium),
              ],
            ),
            const SizedBox(height: 8),
            Row(
              mainAxisAlignment: MainAxisAlignment.spaceBetween,
              children: [
                Text('Platform Fee', style: context.bodyMedium?.copyWith(color: ColorPalette.neutralVariant50)),
                Text(_formatAmount(platformFeeAmount), style: context.bodyMedium),
              ],
            ),
            const SizedBox(height: 8),          
            Text(
              'For online payments, a Payment Gateway charge of $paymentGatewayFeePercent% will be applied.',
              style: context.bodySmall?.copyWith(color: ColorPalette.neutralVariant50),
            ),
            if (isOnlinePayment) ...[
              const SizedBox(height: 8),
              Row(
                mainAxisAlignment: MainAxisAlignment.spaceBetween,
                children: [
                  Text('Payment Gateway $paymentGatewayFeePercent%', style: context.bodyMedium?.copyWith(color: ColorPalette.neutralVariant50)),
                  Text(_formatAmount(paymentGatewayFeeAmount), style: context.bodyMedium),
                ],
              ),
            ],
          ],
        ],
      ),
    );
  }

  void _showCouponsPopup(BuildContext context) {
    showDialog<void>(
      context: context,
      builder: (dialogContext) {
        return Dialog(
          backgroundColor: Colors.transparent,
          elevation: 0,
          insetPadding: const EdgeInsets.symmetric(horizontal: 16, vertical: 24),
          child: ConstrainedBox(
            constraints: BoxConstraints(
              maxHeight: MediaQuery.of(dialogContext).size.height * 0.8,
            ),
            child: Column(
              mainAxisSize: MainAxisSize.min,
              children: [
                Flexible(
                  child: Stack(
                    clipBehavior: Clip.none,
                    alignment: Alignment.topCenter,
                    children: [
                      Container(
                        width: double.infinity,
                        margin: const EdgeInsets.only(top: 36),
                        padding: const EdgeInsets.fromLTRB(12, 52, 12, 20),
                        decoration: BoxDecoration(
                          borderRadius: BorderRadius.circular(20),
                          gradient: const LinearGradient(
                            begin: Alignment.topCenter,
                            end: Alignment.bottomCenter,
                            colors: [Color(0xFFE53935), Color(0xFFB71C1C)],
                          ),
                        ),
                        child: Column(
                          mainAxisSize: MainAxisSize.min,
                          children: [
                            const Text(
                              'Your Coupons',
                              style: TextStyle(
                                color: Colors.white,
                                fontSize: 22,
                                fontWeight: FontWeight.w700,
                              ),
                            ),
                            const SizedBox(height: 4),
                            const Text(
                              'Save more on every Route39 ride',
                              textAlign: TextAlign.center,
                              style: TextStyle(color: Colors.white70, fontSize: 14),
                            ),
                            const SizedBox(height: 16),
                            Flexible(
                              child: SingleChildScrollView(
                                child: Column(
                                  children: [
                                    for (final c in _availableCoupons)
                                      _buildCouponTicket(dialogContext, c),
                                  ],
                                ),
                              ),
                            ),
                            const SizedBox(height: 4),
                            const Text(
                              'More offers coming soon!',
                              style: TextStyle(color: Colors.white70, fontSize: 13),
                            ),
                          ],
                        ),
                      ),
                      Positioned(
                        top: 0,
                        child: Container(
                          width: 72,
                          height: 72,
                          decoration: const BoxDecoration(
                            color: Colors.white,
                            shape: BoxShape.circle,
                          ),
                          child: const Icon(Icons.card_giftcard, color: Colors.red, size: 38),
                        ),
                      ),
                    ],
                  ),
                ),
                const SizedBox(height: 16),
                GestureDetector(
                  onTap: () => Navigator.of(dialogContext).pop(),
                  child: Container(
                    width: 40,
                    height: 40,
                    decoration: BoxDecoration(
                      shape: BoxShape.circle,
                      border: Border.all(color: Colors.white, width: 2),
                    ),
                    child: const Icon(Icons.close, color: Colors.white),
                  ),
                ),
              ],
            ),
          ),
        );
      },
    );
  }

  Widget _buildCouponTicket(BuildContext dialogContext, _AvailableCoupon c) {
    final expiry = c.expiryText;
    return Container(
      margin: const EdgeInsets.only(bottom: 12),
      padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 14),
      decoration: BoxDecoration(
        color: const Color(0xFFFFF4F2),
        borderRadius: BorderRadius.circular(12),
      ),
      child: Row(
        children: [
          SizedBox(
            width: 60,
            child: Column(
              mainAxisSize: MainAxisSize.min,
              children: [
                FittedBox(
                  fit: BoxFit.scaleDown,
                  child: Text(
                    c.discountShort,
                    style: const TextStyle(
                      color: Color(0xFFD32F2F),
                      fontSize: 24,
                      fontWeight: FontWeight.w800,
                    ),
                  ),
                ),
                const Text(
                  'off',
                  style: TextStyle(
                    color: Color(0xFFD32F2F),
                    fontSize: 16,
                    fontWeight: FontWeight.w600,
                  ),
                ),
              ],
            ),
          ),
          Container(
            width: 1,
            height: 44,
            margin: const EdgeInsets.symmetric(horizontal: 10),
            color: const Color(0xFFF3C9C4),
          ),
          Expanded(
            child: Column(
              mainAxisSize: MainAxisSize.min,
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(
                  c.title.isEmpty ? 'Coupon' : c.title,
                  maxLines: 2,
                  overflow: TextOverflow.ellipsis,
                  style: const TextStyle(
                    color: Color(0xFF222222),
                    fontSize: 16,
                    fontWeight: FontWeight.w700,
                  ),
                ),
                const SizedBox(height: 2),
                Text(
                  'Code: ${c.code}',
                  maxLines: 1,
                  overflow: TextOverflow.ellipsis,
                  style: TextStyle(color: Colors.grey.shade700, fontSize: 12),
                ),
                if (expiry != null) ...[
                  const SizedBox(height: 2),
                  Text(
                    expiry,
                    maxLines: 2,
                    overflow: TextOverflow.ellipsis,
                    style: TextStyle(color: Colors.grey.shade600, fontSize: 11),
                  ),
                ],
              ],
            ),
          ),
          const SizedBox(width: 8),
          ElevatedButton(
            style: ElevatedButton.styleFrom(
              backgroundColor: Colors.red,
              foregroundColor: Colors.white,
              shape: const StadiumBorder(),
              elevation: 0,
              minimumSize: Size.zero,
              padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 8),
              tapTargetSize: MaterialTapTargetSize.shrinkWrap,
            ),
            onPressed: () {
              couponController.text = c.code;
              Navigator.of(dialogContext).pop();
            },
            child: const Text(
              'Use it now',
              style: TextStyle(fontSize: 12, fontWeight: FontWeight.w600),
            ),
          ),
        ],
      ),
    );
  }

  // The same font that the "View Details" text button uses.
  TextStyle get _viewDetailsFont {
    final theme = Theme.of(context);
    final style = theme.textButtonTheme.style?.textStyle?.resolve(<WidgetState>{}) ??
        theme.textTheme.labelLarge;
    return TextStyle(
      fontFamily: style?.fontFamily,
      fontFamilyFallback: style?.fontFamilyFallback,
      fontWeight: style?.fontWeight,
      letterSpacing: style?.letterSpacing,
    );
  }

  Widget _buildCouponBox(BuildContext context, List<Place?> waypoints) {
    return Container(
      // No side padding, so the field and button line up with the other cards.
      padding: const EdgeInsets.only(bottom: 12),
      decoration: BoxDecoration(color: ColorPalette.neutralVariant99, borderRadius: BorderRadius.circular(12)),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Row(
            mainAxisAlignment: MainAxisAlignment.spaceBetween,
            children: [
              const Flexible(
                child: Text(
                  'COUPON CODE',
                  style: TextStyle(fontWeight: FontWeight.bold),
                ),
              ),
              TextButton(
                style: TextButton.styleFrom(
                  foregroundColor: Colors.red,
                  padding: EdgeInsets.zero,
                  minimumSize: const Size(0, 44),
                ),
                onPressed: () => _showCouponsPopup(context),
                child: const Text('Coupon ›', style: TextStyle(color: Colors.red)),
              ),
            ],
          ),
          // if (_showCouponList) ...[
          //   const SizedBox(height: 8),
          //   for (final c in _availableCoupons)
          //     GestureDetector(
          //       behavior: HitTestBehavior.opaque,
          //       // Tap a card -> prefill that coupon code in the field below.
          //       onTap: () => couponController.text = c.code,
          //       child: Container(
          //         width: double.infinity,
          //         margin: const EdgeInsets.only(bottom: 6),
          //         padding: const EdgeInsets.all(10),
          //         decoration: BoxDecoration(
          //           color: Colors.white,
          //           borderRadius: BorderRadius.circular(8),
          //           border: Border.all(color: Colors.grey.shade300),
          //         ),
          //         child: Column(
          //           crossAxisAlignment: CrossAxisAlignment.start,
          //           children: [
          //             Row(
          //               children: [
          //                 Expanded(
          //                   child: Text(
          //                     c.title.isEmpty ? c.code : c.title,
          //                     style: const TextStyle(fontWeight: FontWeight.w700),
          //                   ),
          //                 ),
          //                 const SizedBox(width: 8),
          //                 const Text(
          //                   'Click to apply',
          //                   style: TextStyle(
          //                     color: Colors.red,
          //                     fontSize: 12,
          //                     fontWeight: FontWeight.w600,
          //                   ),
          //                 ),
          //               ],
          //             ),
          //             const SizedBox(height: 2),
          //             Text(
          //               'Code: ${c.code} - ${c.discountLabel}',
          //               style: TextStyle(color: Colors.grey.shade700),
          //             ),
          //           ],
          //         ),
          //       ),
          //     ),
          // ],
          const SizedBox(height: 8),
          Container(
            height: 56,
            padding: const EdgeInsets.only(left: 16, right: 6),
            decoration: BoxDecoration(
              color: Colors.white,
              borderRadius: BorderRadius.circular(14),
              border: Border.all(color: const Color(0xFFD5D8DF), width: 1.5),
            ),
            child: Row(
            children: [
              Expanded(
                  child: TextField(
                    controller: couponController,
                    style: _viewDetailsFont.copyWith(fontSize: 16, letterSpacing: 1, color: const Color(0xFF151B2E)),
                    textAlignVertical: TextAlignVertical.center,
                    decoration: const InputDecoration(
                      hintText: 'ENTER COUPON CODE',
                      isDense: true,
                      filled: false,
                      contentPadding: EdgeInsets.zero,
                      border: InputBorder.none,
                      enabledBorder: InputBorder.none,
                      focusedBorder: InputBorder.none,
                    ),
                  ),
              ),
              const SizedBox(width: 8),
              ElevatedButton(
                style: ElevatedButton.styleFrom(
                  backgroundColor: const Color(0xFFBD1A1D),
                  elevation: 0,
                  shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(10)),
                  minimumSize: const Size(0, 44),
                  maximumSize: const Size(double.infinity, 44),
                  padding: const EdgeInsets.symmetric(horizontal: 20),
                  tapTargetSize: MaterialTapTargetSize.shrinkWrap,
                ),
                onPressed: () async {
                  await showDialog<String>(
                    context: context,
                    useSafeArea: false,
                    builder: (context) => EnterCouponDialog(
                      initialCode: couponController.text.trim(),
                      notApplicableMessage: (code) {
                        final c = _availableCoupons
                            .where((x) =>
                                x.code.toLowerCase() == code.trim().toLowerCase())
                            .firstOrNull;
                        if (c == null) return null;
                        return 'Coupon applicable above ${c.minimumRideAmountText}';
                      },
                      calculateFareArgs: Input$CalculateFareInput(points: waypoints.whereType<Place>().map((p) => p.toGql).toList()),
                    ),
                  );
                },
                child: Text(
                  'Apply',
                  style: _viewDetailsFont.copyWith(color: Colors.white, fontSize: 16),
                ),
              ),
            ],
          ),
          ),
        ],
      ),
    );
  }

  // When the rider picks another vehicle and a coupon is already applied,
  // apply the same coupon to that vehicle so its discounted price is shown.
  Future<void> _reapplyCouponFor(String serviceId) async {
    final code = (homeBloc.state.couponCode ?? '').trim();
    if (code.isEmpty) return;
    try {
      final response = await locator<OrderRepository>().calculateFare(
        args: Input$CalculateFareInput(
          points: homeBloc.state.waypoints
              .whereType<Place>()
              .map((p) => p.toGql)
              .toList(),
          orderType: homeBloc.state.orderType,
          couponCode: code,
        ),
      );
      if (!mounted) return;
      // Ignore if the rider already picked another vehicle or removed the coupon.
      if (homeBloc.state.selectedService?.id != serviceId) return;
      if ((homeBloc.state.couponCode ?? '').trim() != code) return;
      if (response.isLoaded && response.data != null) {
        for (final category in response.data!.getFares.services) {
          for (final service in category.services) {
            if (service.id == serviceId) {
              final dynamic withCoupon = service;
              homeBloc.add(
                HomeEvent.onServiceSelected(service: withCoupon, value: true),
              );
            }
          }
        }
      }
    } catch (_) {
      // If this fails, the vehicle simply shows its normal price.
    }
  }

  // Green "saved" card shown under the coupon field once a coupon is applied.
  Widget _buildAppliedCouponCard(HomeState state, dynamic selectedService) {
    final code = (state.couponCode ?? '').trim();
    if (code.isEmpty) return const SizedBox.shrink();
    final cost = ((selectedService?.cost ?? 0) as num).toDouble();
    final after =
        ((selectedService?.costAfterCoupon ?? selectedService?.cost ?? 0) as num)
            .toDouble();
    final saved = (cost - after).clamp(0.0, cost).toDouble();
    if (saved <= 0) return const SizedBox.shrink();
    final amount = saved == saved.roundToDouble()
        ? saved.toStringAsFixed(0)
        : saved.toStringAsFixed(2);
    return Padding(
      padding: const EdgeInsets.only(top: 12),
      child: Container(
        width: double.infinity,
        padding: const EdgeInsets.symmetric(horizontal: 18, vertical: 14),
        decoration: BoxDecoration(
          color: const Color(0xFFEEF7F0),
          borderRadius: BorderRadius.circular(16),
          border: Border.all(color: const Color(0xFF4B8A55), width: 2),
        ),
        child: Row(
          children: [
            Expanded(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                mainAxisSize: MainAxisSize.min,
                children: [
                  Text(
                    '\u20B9$amount saved',
                    style: _viewDetailsFont.copyWith(
                      color: const Color(0xFF2F6B3B),
                      fontSize: 16,
                    ),
                  ),
                  const SizedBox(height: 2),
                  Text(
                    '$code applied',
                    maxLines: 1,
                    overflow: TextOverflow.ellipsis,
                    style: _viewDetailsFont.copyWith(
                      color: const Color(0xFF4A4F57),
                      fontSize: 14,
                    ),
                  ),
                ],
              ),
            ),
            InkWell(
              onTap: _removeCoupon,
              child: Padding(
                padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 8),
                child: Text(
                  'Remove',
                  style: _viewDetailsFont.copyWith(
                    color: const Color(0xFFA5342A),
                    fontSize: 13,
                  ),
                ),
              ),
            ),
          ],
        ),
      ),
    );
  }

  // "Remove": forget the coupon and show the normal fare again.
  void _removeCoupon() {
    final currentId = homeBloc.state.selectedService?.id;
    if (currentId != null) {
      for (final category in widget.serviceCategories) {
        for (final service in category.services) {
          if (service.id == currentId) {
            // These are the original fares, which don't include the coupon.
            final dynamic original = service;
            homeBloc.add(
              HomeEvent.onServiceSelected(service: original, value: true),
            );
          }
        }
      }
    }
    homeBloc.add(HomeEvent.onCouponCodeChanged(couponCode: ''));
  }

  Widget _buildBookingForSection(BuildContext context) {
    return Column(
      mainAxisSize: MainAxisSize.min,
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        Container(
          padding: const EdgeInsets.all(4),
          decoration: BoxDecoration(
            color: const Color(0xFFF3F3F3),
            borderRadius: BorderRadius.circular(16),
          ),
          child: Row(
            children: [
              _buildBookingForOption(
                context,
                'For me',
                !_bookForSomeone,
                () => setState(() => _bookForSomeone = false),
              ),
              _buildBookingForOption(
                context,
                'For someone',
                _bookForSomeone,
                () => setState(() => _bookForSomeone = true),
              ),
            ],
          ),
        ),
        if (_bookForSomeone) ...[
          const SizedBox(height: 16),
          Text(
            'Who\u2019s riding?',
            style: Theme.of(context).textTheme.titleMedium?.copyWith(fontWeight: FontWeight.bold),
          ),
          const SizedBox(height: 10),
          TextField(
            controller: _recipientNameController,
            textCapitalization: TextCapitalization.words,
            onChanged: (_) => setState(() {}),
            decoration: InputDecoration(
              hintText: 'Passenger name',
              prefixIcon: const Icon(Icons.person_outline, size: 20),
              contentPadding: const EdgeInsets.symmetric(vertical: 16),
              border: OutlineInputBorder(borderRadius: BorderRadius.circular(12)),
            ),
          ),
          const SizedBox(height: 12),
          TextField(
            controller: _recipientPhoneController,
            keyboardType: TextInputType.phone,
            inputFormatters: [
              FilteringTextInputFormatter.digitsOnly,
              LengthLimitingTextInputFormatter(10),
            ],
            onChanged: (_) => setState(() {}),
            decoration: InputDecoration(
              hintText: 'Mobile number',
              prefixText: '+91 ',
              prefixIcon: const Icon(Icons.phone_outlined, size: 20),
              contentPadding: const EdgeInsets.symmetric(vertical: 16),
              border: OutlineInputBorder(borderRadius: BorderRadius.circular(12)),
            ),
          ),
          const SizedBox(height: 6),
          // Checkbox removed: the pickup OTP is always sent to the entered number.
          // InkWell(
          //   onTap: () => setState(() => _sendOtpToPassenger = !_sendOtpToPassenger),
          //   child: Row(
          //     children: [
          //       Checkbox(
          //         value: _sendOtpToPassenger,
          //         activeColor: ColorPalette.error40,
          //         materialTapTargetSize: MaterialTapTargetSize.shrinkWrap,
          //         visualDensity: VisualDensity.compact,
          //         onChanged: (v) => setState(() => _sendOtpToPassenger = v ?? false),
          //       ),
          //       const SizedBox(width: 8),
          //       Expanded(
          //         child: Text(
          //           'Send trip details and OTP to this number',
          //           style: context.bodyMedium?.copyWith(color: ColorPalette.neutralVariant50),
          //         ),
          //       ),
          //     ],
          //   ),
          // ),
        ],
        const SizedBox(height: 16),
      ],
    );
  }

  Widget _buildBookingForOption(
    BuildContext context,
    String label,
    bool selected,
    VoidCallback onTap,
  ) {
    return Expanded(
      child: GestureDetector(
        behavior: HitTestBehavior.opaque,
        onTap: onTap,
        child: Container(
          padding: const EdgeInsets.symmetric(vertical: 12),
          alignment: Alignment.center,
          decoration: BoxDecoration(
            color: selected ? Colors.white : Colors.transparent,
            borderRadius: BorderRadius.circular(12),
            border: Border.all(
              color: selected ? const Color(0xFFE5E5E5) : Colors.transparent,
            ),
          ),
          child: Text(
            label,
            style: Theme.of(context).textTheme.titleSmall?.copyWith(
                  fontWeight: FontWeight.w600,
                  color: selected ? ColorPalette.error40 : ColorPalette.neutralVariant50,
                ),
          ),
        ),
      ),
    );
  }

  Widget _buildTotalRow(BuildContext context, HomeState state, dynamic selectedService) {
    final serviceFee = ((selectedService?.cost ?? 0) as num).toDouble();
    final costAfterCoupon = ((selectedService?.costAfterCoupon ?? serviceFee) as num).toDouble();
    final gstAmount = serviceFee * ((selectedService?.gstPercent ?? 0) as num).toDouble() / 100;
    final platformFeeAmount = ((selectedService?.platformFee ?? 0) as num).toDouble();
    final isOnlinePayment = state.selectedPaymentMethod?.paymentMode == PaymentMode.paymentGateway ||
        state.selectedPaymentMethod?.paymentMode == PaymentMode.savedPaymentMethod;
    final paymentGatewayFeeAmount =
        isOnlinePayment ? serviceFee * ((selectedService?.paymentGatewayFee ?? 0) as num).toDouble() / 100 : 0.0;
    final double totalAmount = costAfterCoupon + gstAmount + platformFeeAmount + paymentGatewayFeeAmount;
    return Align(
      alignment: Alignment.centerLeft,
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Text('TOTAL AMOUNT', style: context.bodySmall?.copyWith(color: ColorPalette.neutralVariant50)),
          Text(
            _formatAmount(totalAmount),
            style: context.titleLarge?.copyWith(
              color: Colors.black,
              fontWeight: FontWeight.bold,
            ),
          ),
        ],
      ),
    );
  }
}
