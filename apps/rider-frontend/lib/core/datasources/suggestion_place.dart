import 'package:generic_map/generic_map.dart';
import 'package:latlong2/latlong.dart';

/// Autocomplete suggestion without coordinates. Location is fetched only when tapped.
class SuggestionPlace extends Place {
  final String placeId;

  SuggestionPlace({
    required this.placeId,
    required String title,
    required String address,
  }) : super(LatLng(0, 0), address, title);
}
