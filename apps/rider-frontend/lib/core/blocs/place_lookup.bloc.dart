import 'dart:math';

import 'package:flutter_bloc/flutter_bloc.dart';
import 'package:ridy/core/datasources/suggestion_place.dart';
import 'package:freezed_annotation/freezed_annotation.dart';
import 'package:generic_map/generic_map.dart';
import 'package:injectable/injectable.dart';
import 'package:latlong2/latlong.dart';
import 'package:ridy/core/datasources/geo_datasource.dart';
import 'package:rxdart/rxdart.dart';
import 'package:api_response/api_response.dart';

part 'place_lookup.event.dart';
part 'place_lookup.state.dart';
part 'place_lookup.bloc.freezed.dart';

@lazySingleton
class PlaceLookupBloc extends Bloc<PlaceLookupEvent, PlaceLookupState> {
  final GeoDatasource geoDatasource;

  // Google Places session: one token per search, closed when a place is picked
  String _sessionToken = _newSessionToken();
  String _language = 'en';

  static String _newSessionToken() {
    final r = Random.secure();
    return List.generate(32, (_) => r.nextInt(16).toRadixString(16)).join();
  }

  /// Suggestions have no location yet; fetch it only when the rider taps one.
  Future<Place?> resolvePlace(Place place) async {
    if (place is! SuggestionPlace) return place;
    final res = await geoDatasource.getPlaceDetails(
      placeId: place.placeId,
      language: _language,
      sessionToken: _sessionToken,
    );
    _sessionToken = _newSessionToken();
    final details = res.data;
    if (details == null) return null;
    return Place(details.latLng, place.address.isNotEmpty ? place.address : details.address, place.title);
  }

  PlaceLookupBloc(this.geoDatasource) : super(const PlaceLookupState.initial()) {
    on<PlaceLookupEvent>(
      (event, emit) async {
        switch (event) {
          case PlaceLookupEvent$OnStarted():
            emit(const PlaceLookupState.initial());
            break;

          case PlaceLookupEvent$OnQueryChanged(
            :final query,
            :final latLng,
            :final radius,
            :final language,
            :final mapProvider,
          ):
            if (query?.isEmpty ?? true) {
              add(const PlaceLookupEvent.onStarted());
              return;
            }

            if (query!.length < 3) {
              emit(const PlaceLookupState.moreCharacters());
              return;
            }

            emit(const PlaceLookupState.loading());

            _language = language;
            // Popular Places (Bus Stand / Railway) keep the old search; typed searches use suggestions
            final isPopular = RegExp(r'^(bus stand|railway station)\b', caseSensitive: false).hasMatch(query.trim());
            final result = isPopular
                ? await geoDatasource.getNearbyPlaces(
              query: query,
              latLng: latLng,
              radius: radius,
              language: language,
              mapProvider: mapProvider,
            )
                : await geoDatasource.searchPlaces(
                    query: query,
                    latLng: latLng,
                    language: language,
                    sessionToken: _sessionToken,
                  );

            if (result is ApiResponseError) {
              emit(PlaceLookupState.error((result as ApiResponseError).message));
            } else {
              emit(PlaceLookupState.loaded(places: (result as ApiResponseLoaded<List<Place>>).data));
            }
            break;
        }
      },
      transformer: (events, mapper) {
        final debouncedEvents = events
            .where((event) => ((event is PlaceLookupEvent$OnQueryChanged && ((event).query?.length ?? 0) > 2)))
            .debounceTime(const Duration(milliseconds: 500));
        final notDebouncedEvents = events.where(
          (event) => !(event is PlaceLookupEvent$OnQueryChanged && ((event).query?.length ?? 0) > 2),
        );
        return MergeStream([debouncedEvents, notDebouncedEvents]).flatMap(mapper);
      },
    );
  }

  void onStarted() => add(const PlaceLookupEvent.onStarted());
}
