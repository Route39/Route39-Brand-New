import 'dart:convert';
import 'dart:math' as math;
import 'dart:ui' as ui;
import 'package:flutter/widgets.dart';
import 'package:flutter_overlay_window/flutter_overlay_window.dart';
import 'package:ridy_driver/core/services/pickup_route_service.dart';

class RideOverlayService {
  static Future<void> requestPermission() async {
    final hasPermission = await FlutterOverlayWindow.isPermissionGranted();
    if (!hasPermission) {
      await FlutterOverlayWindow.requestPermission();
    }
  }

  static Future<void> _close() async {
    final isActive = await FlutterOverlayWindow.isActive();
    if (isActive) {
      FlutterOverlayWindow.shareData(jsonEncode({"type": "none"}));
      await Future.delayed(const Duration(milliseconds: 50));
      await FlutterOverlayWindow.closeOverlay();
      await Future.delayed(const Duration(milliseconds: 200));
    }
  }

  static Future<void> showBubble() async {
    if (WidgetsBinding.instance.lifecycleState == AppLifecycleState.resumed) return;
    final hasPermission = await FlutterOverlayWindow.isPermissionGranted();
    if (!hasPermission) return;

    await _close();

    await FlutterOverlayWindow.showOverlay(
      height: 200,
      width: 200,
      alignment: OverlayAlignment.centerRight,
      flag: OverlayFlag.defaultFlag,
      visibility: NotificationVisibility.visibilityPublic,
      overlayTitle: "Route39 Pilot",
      enableDrag: true,
      positionGravity: PositionGravity.none,
    );
    await Future.delayed(const Duration(milliseconds: 300));
    await FlutterOverlayWindow.shareData(jsonEncode({"type": "bubble"}));
  }

  static Future<void> showOrderScreen({
    String? orderId,
    String? token,
    String? gqlUrl,
    required String serviceName,
    required String fare,
    required String distance,
    required String duration,
    String? pickupAddress,
    String? dropoffAddress,
    double? driverLat,
    double? driverLng,
    double? pickupLat,
    double? pickupLng,
  }) async {
    if (WidgetsBinding.instance.lifecycleState == AppLifecycleState.resumed) return;
    final hasPermission = await FlutterOverlayWindow.isPermissionGranted();
    if (!hasPermission) return;

    // Real road distance from the backend. If it is slow (over 1.5 s) or fails,
    // the straight-line estimate is used, so the overlay is never held up.
    final road = await PickupRouteService.fetch(
      key: orderId,
      driverLat: driverLat,
      driverLng: driverLng,
      pickupLat: pickupLat,
      pickupLng: pickupLng,
      timeout: const Duration(milliseconds: 1500),
    );
    final pickupMeters =
        road?.meters ?? pickupLegMeters(driverLat, driverLng, pickupLat, pickupLng);
    await _close();
    // Half-screen bottom card (Rapido-style).
    final screenPx =
        ui.PlatformDispatcher.instance.views.first.physicalSize.height;
    await FlutterOverlayWindow.showOverlay(
      height: (screenPx * 0.7).toInt(),
      width: WindowSize.matchParent,
      alignment: OverlayAlignment.topCenter,
      flag: OverlayFlag.defaultFlag,
      visibility: NotificationVisibility.visibilityPublic,
      overlayTitle: "Route39 Pilot",
      enableDrag: false,
      positionGravity: PositionGravity.none,
    );
    await Future.delayed(const Duration(milliseconds: 300));
    await FlutterOverlayWindow.shareData(jsonEncode({
      "type": "new_order",
      "orderId": orderId,
      "token": token,
      "gqlUrl": gqlUrl,
      "serviceName": serviceName,
      "fare": fare,
      "distance": distance,
      "duration": duration,
      "pickupAddress": pickupAddress,
      "dropoffAddress": dropoffAddress,
      "pickupDistance": pickupMeters == null
          ? ''
          : '${(pickupMeters / 1000).toStringAsFixed(1)} km',
      "pickupDuration": pickupMeters == null
          ? ''
          : '${((road?.seconds ?? pickupMeters / 1000 / 25 * 3600) / 60).ceil().clamp(1, 9999)} min',
    }));
  }

  /// Driver -> pickup distance in metres: straight line x 1.3 road factor
  /// (same estimate the backend push uses; ETA is taken at 25 km/h).
  /// Null when either location is unknown.
  static double? pickupLegMeters(
      double? aLat, double? aLng, double? bLat, double? bLng) {
    if (aLat == null || aLng == null || bLat == null || bLng == null) {
      return null;
    }
    const r = 6371000.0;
    final p1 = aLat * math.pi / 180, p2 = bLat * math.pi / 180;
    final dp = (bLat - aLat) * math.pi / 180;
    final dl = (bLng - aLng) * math.pi / 180;
    final h = math.sin(dp / 2) * math.sin(dp / 2) +
        math.cos(p1) * math.cos(p2) * math.sin(dl / 2) * math.sin(dl / 2);
    return r * 2 * math.atan2(math.sqrt(h), math.sqrt(1 - h)) * 1.3;
  }

  static Future<void> closeOverlay() async {
    await _close();
  }
}
