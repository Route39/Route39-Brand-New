abstract class FirebaseRepository {
  Future<void> retrieveAndUpdateFcmToken();
  Future<void> initializeNotificationListener();
  Future<void> setEngagementEnabled(bool enabled, String locale);
}
