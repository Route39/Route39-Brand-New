import { Args, Int, Query, Resolver } from '@nestjs/graphql';
import { PlaceDTO } from '@ridy/database';
import { GeoProvider } from './dto/geo-provider.enum';
import { PlaceSuggestionDTO } from './dto/place-suggestion.dto';
import { GoogleGeoService } from './google-geo.service';
import { NominitamGeoService } from './nominitam-geo.service';
import { Point } from '../interfaces/point';
import { SharedConfigurationService } from '../config/shared-configuration.service';

@Resolver()
export class GeoResolver {
  constructor(
    private googleGeoService: GoogleGeoService,
    private nominitamGeoService: NominitamGeoService,
    private configService: SharedConfigurationService,
  ) {}

  @Query(() => [PlaceDTO])
  async getPlaces(
    @Args('keyword') keyword: string,
    @Args('location', { nullable: true }) location?: Point,
    @Args('radius', {
      nullable: true,
      type: () => Int,
      description: 'Search radius from location argument in meters',
    })
    radius?: number,
    @Args('language', { nullable: true }) language?: string,
    @Args('provider', { nullable: true, type: () => GeoProvider })
    provider?: GeoProvider,
    @Args('apiKey', { nullable: true }) apiKey?: string,
  ): Promise<PlaceDTO[]> {
    const serverProvider = process.env.GEO_PROVIDER as EnvGeoProvider;
    const configs = await this.configService.getConfiguration();
    const serverApiKey = configs?.backendMapsAPIKey;
    if (serverApiKey == null && apiKey?.length == 0) {
      throw new Error('Invalid API Key');
    }
    if (serverProvider != null) {
      if (serverProvider == 'google') {
        provider = GeoProvider.GOOGLE;
      }
      if (serverProvider == 'nominitam') {
        provider = GeoProvider.NOMINATIM;
      }
    }
    if (provider === GeoProvider.GOOGLE) {
      return this.googleGeoService.getPlaces({
        keyword,
        location,
        language,
      });
    } else {
      return this.nominitamGeoService.getPlaces({
        keyword,
        location,
        radius,
        language,
      });
    }
  }

  @Query(() => [PlaceSuggestionDTO])
  async searchPlaces(
    @Args('keyword') keyword: string,
    @Args('location', { nullable: true }) location?: Point,
    @Args('language', { nullable: true }) language?: string,
    @Args('sessionToken', { nullable: true }) sessionToken?: string,
  ): Promise<PlaceSuggestionDTO[]> {
    return this.googleGeoService.searchPlaces({ keyword, location, language, sessionToken });
  }

  @Query(() => PlaceDTO)
  async getPlaceDetails(
    @Args('placeId') placeId: string,
    @Args('language', { nullable: true }) language?: string,
    @Args('sessionToken', { nullable: true }) sessionToken?: string,
  ): Promise<PlaceDTO> {
    return this.googleGeoService.getPlaceDetails({ placeId, language, sessionToken });
  }

  @Query(() => PlaceDTO)
  async reverseGeocode(
    @Args('location') location: Point,
    @Args('language', { nullable: true }) language?: string,
    @Args('provider', { nullable: true, type: () => GeoProvider })
    provider?: GeoProvider,
    @Args('apiKey', { nullable: true }) apiKey?: string,
  ): Promise<PlaceDTO> {
    const serverProvider = process.env.GEO_PROVIDER as EnvGeoProvider;
    const configs = await this.configService.getConfiguration();
    const serverApiKey = configs?.backendMapsAPIKey;
    if (serverApiKey == null && apiKey?.length == 0) {
      throw new Error('Invalid API Key');
    }
    if (serverProvider != null) {
      if (serverProvider == 'google') {
        provider = GeoProvider.GOOGLE;
      }
      if (serverProvider == 'nominitam') {
        provider = GeoProvider.NOMINATIM;
      }
    }
    if (provider === GeoProvider.GOOGLE) {
      return this.googleGeoService.reverseGeocode({
        lat: location.lat,
        lng: location.lng,
        language,
      });
    } else {
      return this.nominitamGeoService.reverseGeocode({
        lat: location.lat,
        lng: location.lng,
        language,
      });
    }
  }
}

type EnvGeoProvider = 'google' | 'nominitam';
