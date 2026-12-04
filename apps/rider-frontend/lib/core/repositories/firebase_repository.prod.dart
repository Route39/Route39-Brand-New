import 'dart:async';

import 'package:firebase_messaging/firebase_messaging.dart';
import 'package:flutter/foundation.dart';
import 'package:injectable/injectable.dart';
import 'package:ridy/config/env.dart';
import 'package:ridy/core/datasources/graphql_datasource.dart';
import 'package:ridy/core/graphql/documents/home.graphql.dart';
import 'package:ridy/core/repositories/firebase_repository.dart';
import 'package:ridy/core/blocs/notification_history.cubit.dart';
import 'package:ridy/config/locator/locator.dart';
import 'package:ridy/core/services/local_notification_service.dart'; // NEW

@prod
@LazySingleton(as: FirebaseRepository)
class FirebaseRepositoryImpl implements FirebaseRepository {
  final GraphqlDatasource _graphqlDatasource;

  FirebaseRepositoryImpl(this._graphqlDatasource);

  StreamSubscription<String>? _tokenRefreshSubscription;
  StreamSubscription<RemoteMessage>? _messageSubscription;

  @override
  Future<void> initializeNotificationListener() async {
    if (_messageSubscription != null) return;

    final messaging = FirebaseMessaging.instance;

    // NEW: show banners on iOS while the app is open
    await messaging.setForegroundNotificationPresentationOptions(
      alert: true,
      badge: true,
      sound: true,
    );

    // CHANGED: also show a local notification on Android when the app is open
    _messageSubscription = FirebaseMessaging.onMessage.listen((message) {
      _saveNotification(message);
      final text = _resolveText(message);
      if (text.$1.isEmpty && text.$2.isEmpty) return;
      final type = message.data['type']?.toString();
      final channel = switch (type) {
        'message' => 'message',
        'engagement' || 'announcement' => 'engagement',
        _ => 'tripEvents',
      };
      LocalNotificationService.show(text.$1, text.$2, channel: channel);
    });

    FirebaseMessaging.onMessageOpenedApp.listen((message) {
      _saveNotification(message);
    });

    final initialMessage = await messaging.getInitialMessage();
    if (initialMessage != null) {
      _saveNotification(initialMessage);
    }
  }

  // NEW: one place that works out title/body (server loc-keys have no title)
  (String, String) _resolveText(RemoteMessage message) {
    final type = message.data['type']?.toString();
    final notification = message.notification;

    String title = notification?.title ?? '';
    String body = notification?.body ?? '';

    final fallback = _notificationText(type);
    if (title.isEmpty) title = fallback.$1;
    if (body.isEmpty) body = fallback.$2;
    return (title, body);
  }

  // Only ride/trip events and chat/support messages go into the in-app
  // history. Admin-panel pushes (announcements, quotes, motivation, etc.)
  // are not saved there.
  static const Set<String> _historyTypes = {
    'accepted',
    'bookingAssigned',
    'arrived',
    'started',
    'waitingForPostPay',
    'finished',
    'canceled',
    'message',
  };

  void _saveNotification(RemoteMessage message) {
    final type = message.data['type']?.toString();
    if (type == null || !_historyTypes.contains(type)) return;
    final text = _resolveText(message);
    if (text.$1.isEmpty && text.$2.isEmpty) return;
    locator<NotificationHistoryCubit>().add(text.$1, text.$2);
  }

  (String, String) _notificationText(String? type) {
    switch (type) {
      case 'accepted':
        return ('Driver Accepted', 'A driver has accepted your request');
      case 'bookingAssigned':
        return ('Driver Assigned', 'A driver has been assigned to your trip');
      case 'arrived':
        return ('Driver Arrived', 'Driver has arrived to your location');
      case 'started':
        return ('Trip Started', 'Trip has been started');
      case 'waitingForPostPay':
        return ('Trip Finished', 'Waiting for post-pay');
      case 'finished':
        return ('Trip Finished', 'Trip has been finished.');
      case 'canceled':
        return ('Trip Canceled', 'Your trip has been canceled');
      case 'message':
        return ('New Message', 'You have received a new message');
      default:
        return ('', '');
    }
  }

  @override
  Future<void> retrieveAndUpdateFcmToken() async {
    // Cancel any previous listener, then always (re)send the token so that
    // whoever is logged in now gets this device's token.
    await _tokenRefreshSubscription?.cancel();
    _tokenRefreshSubscription = null;
    try {
      FirebaseMessaging messaging = FirebaseMessaging.instance;
      NotificationSettings settings = await messaging
          .requestPermission(
            alert: true,
            announcement: true,
            badge: true,
            carPlay: true,
            criticalAlert: false,
            provisional: false, 
            sound: true,
          )
          .timeout(
            const Duration(seconds: 5),
            onTimeout: () {
              throw Exception('Push notification permission request timed out');
            },
          );
      if (settings.authorizationStatus == AuthorizationStatus.denied) return;
      final token = await messaging.getToken(
        vapidKey: Env.firebaseMessagingVapidKey,
      );
      _tokenRefreshSubscription = messaging.onTokenRefresh.listen((newToken) {
        _graphqlDatasource.mutate(
          Options$Mutation$UpdateFcmToken(
            variables: Variables$Mutation$UpdateFcmToken(token: newToken),
          ),
        );
      });
      if (token != null) {
        await _graphqlDatasource.mutate(
          Options$Mutation$UpdateFcmToken(
            variables: Variables$Mutation$UpdateFcmToken(token: token),
          ),
        );
      }
    } catch (e) {
      if (kDebugMode) {
        print(e);
      }
    }
  }

  // NEW: for quotes / motivation / cheer messages (opt-in toggle later)
  @override
  Future<void> setEngagementEnabled(bool enabled, String locale) async {
    if (kIsWeb) return;
    try {
      final m = FirebaseMessaging.instance;
      if (enabled) {
        await m.subscribeToTopic('riders-${locale == 'ta' ? 'ta' : 'en'}');
      } else {
        await m.unsubscribeFromTopic('riders-en');
        await m.unsubscribeFromTopic('riders-ta');
      }
    } catch (e) {
      if (kDebugMode) print(e);
    }
  }
}