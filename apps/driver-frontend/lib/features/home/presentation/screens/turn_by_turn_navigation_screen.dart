import 'dart:io';

import 'package:flutter/foundation.dart';
import 'package:flutter/material.dart';
import 'package:generic_map/interfaces/place.dart';
import 'package:url_launcher/url_launcher_string.dart';

/// Opens turn-by-turn navigation to [place] (Google Maps, with Apple Maps
/// fallback on iOS), then returns.
/// (In-app Navigation SDK removed: it clashes with google_maps_flutter on iOS.)
class TurnByTurnNavigationScreen extends StatefulWidget {
  static bool isOpen = false;
  final Place place;
  const TurnByTurnNavigationScreen({super.key, required this.place});
  @override
  State<TurnByTurnNavigationScreen> createState() => _TurnByTurnNavigationScreenState();
}

class _TurnByTurnNavigationScreenState extends State<TurnByTurnNavigationScreen> {
  @override
  void initState() {
    super.initState();
    TurnByTurnNavigationScreen.isOpen = true;
    WidgetsBinding.instance.addPostFrameCallback((_) => _open());
  }

  Future<void> _open() async {
    final ll = widget.place.latLng;
    final googleWebUrl =
        'https://www.google.com/maps/dir/?api=1&destination=${ll.latitude},${ll.longitude}&travelmode=driving&dir_action=navigate';
    try {
      if (!kIsWeb && Platform.isIOS) {
        final googleAppUrl =
            'comgooglemaps://?daddr=${ll.latitude},${ll.longitude}&directionsmode=driving';
        final appleMapsUrl =
            'https://maps.apple.com/?daddr=${ll.latitude},${ll.longitude}&dirflg=d';
        if (await canLaunchUrlString(googleAppUrl)) {
          await launchUrlString(googleAppUrl, mode: LaunchMode.externalApplication);
        } else if (await canLaunchUrlString(appleMapsUrl)) {
          await launchUrlString(appleMapsUrl, mode: LaunchMode.externalApplication);
        } else {
          await launchUrlString(googleWebUrl, mode: LaunchMode.externalApplication);
        }
      } else {
        await launchUrlString(googleWebUrl, mode: LaunchMode.externalApplication);
      }
    } catch (_) {}
    if (mounted) Navigator.of(context).pop();
  }

  @override
  void dispose() {
    TurnByTurnNavigationScreen.isOpen = false;
    super.dispose();
  }

  @override
  Widget build(BuildContext context) =>
      const Scaffold(body: Center(child: CircularProgressIndicator()));
}
