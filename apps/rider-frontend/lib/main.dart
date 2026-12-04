import 'package:flutter_web_plugins/url_strategy.dart';
import 'core/services/ios_update_gate.dart';
import 'core/services/app_update_checker.dart';
import 'core/services/local_notification_service.dart';
import 'package:firebase_messaging/firebase_messaging.dart';
import 'package:better_localization/l10n/messages.dart';
import 'package:firebase_core/firebase_core.dart';
import 'package:flutter/foundation.dart';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_bloc/flutter_bloc.dart';
import 'package:hive_flutter/hive_flutter.dart';
import 'package:hydrated_bloc/hydrated_bloc.dart';
import 'package:path_provider/path_provider.dart';
import 'package:ridy/config/env.dart';
import 'package:ridy/config/locator/locator.dart';
import 'package:flutter_common/core/theme/theme.dart';
import 'package:ridy/config/theme/fonts.dart';
import 'package:ridy/core/blocs/settings.bloc.dart';
import 'package:ridy/firebase_options.dart';

import 'package:flutter_dotenv/flutter_dotenv.dart';
import 'config/router/app_router.dart';
import 'config/router/router_observer.dart';
import 'core/presentation/route39_splash.dart';
import 'package:sentry_flutter/sentry_flutter.dart';

void main() async {
  usePathUrlStrategy();
  try {
    SentryWidgetsFlutterBinding.ensureInitialized();
    Future.delayed(const Duration(seconds: 4), () => checkForAppUpdate(force: false));
    await dotenv.load(
        fileName: '.env.${kReleaseMode ? 'prod' : 'dev'}', isOptional: true);
    HydratedBloc.storage = await HydratedStorage.build(
      storageDirectory: kIsWeb
          ? HydratedStorageDirectory.web
          : HydratedStorageDirectory((await getTemporaryDirectory()).path),
    );

    // await HydratedBloc.storage.clear();
    configureDependencies();
    await Hive.initFlutter();
    try {
      await Firebase.initializeApp(
        options: kIsWeb ? DefaultFirebaseOptions.currentPlatform : null,
      );
    } catch (e) {
      if (!e.toString().contains('duplicate-app')) {
        rethrow;
      }
    }
    try {
      await LocalNotificationService.init();
    } catch (e) {
      debugPrint('Local notifications init failed: $e');
    }
    if (dotenv.maybeGet('SENTRY_DSN') != null) {
      await SentryFlutter.init(
        (options) {
          options.dsn = dotenv.maybeGet('SENTRY_DSN');
          // Set tracesSampleRate to 1.0 to capture 100% of transactions for tracing.
          // We recommend adjusting this value in production.
          options.tracesSampleRate = 1.0;
          // The sampling rate for profiling is relative to tracesSampleRate
          // Setting to 1.0 will profile 100% of sampled transactions:
          // options.profilesSampleRate = 1.0; // removed in Sentry 10
        },
        appRunner: () => runApp(SentryWidget(child: const MyApp())),
      );
    } else {
      runApp(const MyApp());
    }
  } catch (e, stackTrace) {
    runApp(
      MaterialApp(
        home: Scaffold(
          body: Center(
            child: SingleChildScrollView(
              child: Padding(
                padding: const EdgeInsets.all(16.0),
                child: Text(
                  'Initialization Error:\n$e\n\n$stackTrace',
                  style: const TextStyle(color: Colors.red, fontSize: 12),
                  textDirection: TextDirection.ltr,
                ),
              ),
            ),
          ),
        ),
      ),
    );
  }
}

class MyApp extends StatelessWidget {
  const MyApp({super.key});

  @override
  Widget build(BuildContext context) {
    var shortestSide = MediaQuery.of(context).size.shortestSide;
    if (shortestSide < 600) {
      SystemChrome.setPreferredOrientations([
        DeviceOrientation.portraitUp,
        DeviceOrientation.portraitDown,
      ]);
    }
    return BlocProvider.value(
      value: locator<SettingsCubit>(),
      child: BlocBuilder<SettingsCubit, SettingsState>(
        builder: (context, state) {
          return MaterialApp.router(
            debugShowCheckedModeBanner: false,
            title: Env.appName,
            themeMode: ThemeMode.light,
            theme: AppTheme.light(Fonts.primary, Fonts.secondary),
            darkTheme: AppTheme.dark(Fonts.primary, Fonts.secondary),
            locale: Locale(state.locale),
            localizationsDelegates: S.localizationsDelegates,
            supportedLocales: S.supportedLocales,
            routerConfig: locator<AppRouter>().config(
              navigatorObservers: () => [RouterObserver()],
            ),
            builder: (context, child) {
              return IosUpdateGate(
                bundleId: 'com.route39.rider',
                force: false,
                child: Route39Splash(child: child ?? const SizedBox()),
              );
            },
          );
        },
      ),
    );
  }
}
