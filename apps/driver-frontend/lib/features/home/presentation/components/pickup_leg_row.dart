import 'package:flutter/material.dart';
import 'package:ridy_driver/core/extensions/extensions.dart';
import 'package:ridy_driver/core/services/pickup_route_service.dart';
import 'package:ridy_driver/core/services/ride_overlay_service.dart';

/// "4.3 km away • 11 min to reach pickup" for the in-app ride request card.
class PickupLegRow extends StatefulWidget {
  final String requestId;
  final double? driverLat;
  final double? driverLng;
  final double? pickupLat;
  final double? pickupLng;

  const PickupLegRow({
    super.key,
    required this.requestId,
    this.driverLat,
    this.driverLng,
    this.pickupLat,
    this.pickupLng,
  });

  @override
  State<PickupLegRow> createState() => _PickupLegRowState();
}

class _PickupLegRowState extends State<PickupLegRow> {
  PickupRoute? _road;

  @override
  void initState() {
    super.initState();
    _road = PickupRouteService.cached(widget.requestId);
    if (_road == null) _fetch();
  }

  @override
  void didUpdateWidget(covariant PickupLegRow old) {
    super.didUpdateWidget(old);
    // Driver location arrived after the card appeared: fetch now.
    final hadLocation = old.driverLat != null && old.driverLng != null;
    final hasLocation = widget.driverLat != null && widget.driverLng != null;
    if (_road == null && !hadLocation && hasLocation) _fetch();
  }

  Future<void> _fetch() async {
    final r = await PickupRouteService.fetch(
      key: widget.requestId,
      driverLat: widget.driverLat,
      driverLng: widget.driverLng,
      pickupLat: widget.pickupLat,
      pickupLng: widget.pickupLng,
    );
    if (mounted && r != null) setState(() => _road = r);
  }

  @override
  Widget build(BuildContext context) {
    final meters = _road?.meters ??
        RideOverlayService.pickupLegMeters(
          widget.driverLat,
          widget.driverLng,
          widget.pickupLat,
          widget.pickupLng,
        );
    if (meters == null) return const SizedBox.shrink();
    final seconds = _road?.seconds ?? meters / 1000 / 25 * 3600;
    final km = (meters / 1000).toStringAsFixed(1);
    final mins = (seconds / 60).ceil().clamp(1, 9999);
    return Padding(
      padding: const EdgeInsets.only(bottom: 8),
      child: Row(children: [
        const Icon(Icons.directions_car, size: 16, color: Color(0xFFB71C1C)),
        const SizedBox(width: 6),
        Flexible(
          child: Text(
            '$km km away  •  $mins min to reach pickup',
            style: context.bodyMedium?.copyWith(fontWeight: FontWeight.w700),
          ),
        ),
      ]),
    );
  }
}