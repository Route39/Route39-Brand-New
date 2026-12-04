import 'package:flutter/foundation.dart';
import 'package:graphql/client.dart' show QueryOptions, FetchPolicy, gql;
import 'package:ridy_driver/config/locator/locator.dart';
import 'package:ridy_driver/core/datasources/graphql_datasource.dart';

/// Real driving distance (metres) and time (seconds) from driver to pickup.
class PickupRoute {
  final double meters;
  final double seconds;
  const PickupRoute(this.meters, this.seconds);
}

class PickupRouteService {
  static final Map<String, PickupRoute> _cache = {};
  static final Map<String, Future<PickupRoute?>> _pending = {};

  static const String _document = r'''
    query PickupRoute($input: PickupRouteInput!) {
      pickupRoute(input: $input) {
        distance
        duration
      }
    }
  ''';

  /// Road route already fetched for this request, if any.
  static PickupRoute? cached(String? key) => key == null ? null : _cache[key];

  /// Fetches the road route (once per [key]). Returns null when it is slow or
  /// fails, so callers keep using the straight-line estimate.
  static Future<PickupRoute?> fetch({
    String? key,
    required double? driverLat,
    required double? driverLng,
    required double? pickupLat,
    required double? pickupLng,
    Duration timeout = const Duration(seconds: 3),
  }) {
    if (driverLat == null ||
        driverLng == null ||
        pickupLat == null ||
        pickupLng == null) {
      return Future.value(null);
    }
    if (key != null) {
      final hit = _cache[key];
      if (hit != null) return Future.value(hit);
      final running = _pending[key];
      if (running != null) return running;
    }
    final future =
        _load(driverLat, driverLng, pickupLat, pickupLng, timeout).then((route) {
      if (key != null) {
        _pending.remove(key);
        if (route != null) {
          if (_cache.length > 40) _cache.clear();
          _cache[key] = route;
        }
      }
      return route;
    });
    if (key != null) _pending[key] = future;
    return future;
  }

  static Future<PickupRoute?> _load(
    double fromLat,
    double fromLng,
    double toLat,
    double toLng,
    Duration timeout,
  ) async {
    try {
      final res = await locator<GraphqlDatasource>()
          .query<PickupRoute?>(
            QueryOptions<PickupRoute?>(
              document: gql(_document),
              fetchPolicy: FetchPolicy.noCache,
              variables: {
                'input': {
                  'fromLat': fromLat,
                  'fromLng': fromLng,
                  'toLat': toLat,
                  'toLng': toLng,
                },
              },
              parserFn: (data) {
                final r = data['pickupRoute'];
                if (r == null) return null;
                return PickupRoute(
                  (r['distance'] as num).toDouble(),
                  (r['duration'] as num).toDouble(),
                );
              },
            ),
          )
          .timeout(timeout);
      final route = res.data;
      if (route == null || route.meters <= 0) return null;
      return route;
    } catch (e) {
      if (kDebugMode) debugPrint('[PickupRoute] $e');
      return null;
    }
  }
}