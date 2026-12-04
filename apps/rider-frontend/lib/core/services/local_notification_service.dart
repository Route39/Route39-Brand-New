import 'package:flutter/foundation.dart';
import 'package:flutter_local_notifications/flutter_local_notifications.dart';

class LocalNotificationService {
  static final _plugin = FlutterLocalNotificationsPlugin();

  static const _trip = AndroidNotificationChannel(
      'tripEvents', 'Trip updates', importance: Importance.high);
  static const _msg = AndroidNotificationChannel(
      'message', 'Messages', importance: Importance.high);
  static const _engagement = AndroidNotificationChannel(
      'engagement', 'Tips & motivation', importance: Importance.defaultImportance);

  static Future<void> init() async {
    if (kIsWeb || defaultTargetPlatform != TargetPlatform.android) return;
    await _plugin.initialize(
      settings: const InitializationSettings(
        android: AndroidInitializationSettings('@drawable/notification_icon'),
      ),
    );
    final android = _plugin.resolvePlatformSpecificImplementation<
        AndroidFlutterLocalNotificationsPlugin>();
    await android?.createNotificationChannel(_trip);
    await android?.createNotificationChannel(_msg);
    await android?.createNotificationChannel(_engagement);
  }

  static Future<void> show(String title, String body,
      {String channel = 'tripEvents'}) async {
    if (kIsWeb || defaultTargetPlatform != TargetPlatform.android) return;
    final name = switch (channel) {
      'message' => 'Messages',
      'engagement' => 'Tips & motivation',
      _ => 'Trip updates',
    };
    await _plugin.show(
      id: DateTime.now().millisecondsSinceEpoch ~/ 1000,
      title: title,
      body: body,
      notificationDetails: NotificationDetails(
        android: AndroidNotificationDetails(
          channel,
          name,
          importance: channel == 'engagement' ? Importance.defaultImportance : Importance.high,
          priority: channel == 'engagement' ? Priority.defaultPriority : Priority.high,
          icon: '@drawable/notification_icon',
        ),
      ),
    );
  }
}