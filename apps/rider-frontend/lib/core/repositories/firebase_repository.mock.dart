import 'package:injectable/injectable.dart';
import 'package:ridy/core/repositories/firebase_repository.dart';

@dev
@LazySingleton(as: FirebaseRepository)
class FirebaseRepositoryMock implements FirebaseRepository {
  @override
  Future<void> retrieveAndUpdateFcmToken() async {}

  @override
  Future<void> initializeNotificationListener() async {}

  @override
  Future<void> setEngagementEnabled(bool enabled, String locale) async {}
}
