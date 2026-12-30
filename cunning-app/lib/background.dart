import 'package:flutter/widgets.dart';
import 'package:flutter_local_notifications/flutter_local_notifications.dart';
import 'package:path_provider/path_provider.dart';
import 'package:workmanager/workmanager.dart';

import 'server.dart';
import 'store.dart';

final _notifications = FlutterLocalNotificationsPlugin();
bool _ready = false;

Future<void> _prepare() async {
  if (_ready) return;
  await _notifications.initialize(
    settings: const InitializationSettings(
      android: AndroidInitializationSettings('ic_notify'),
    ),
  );
  _ready = true;
}

Future<void> showNotice(Notice? n) async {
  if (n == null) return;
  await _prepare();
  if (n == Notice.clear) return _notifications.cancel(id: 1);
  await _notifications.show(
    id: 1,
    title: n.title,
    body: n.body,
    notificationDetails: const NotificationDetails(
      android: AndroidNotificationDetails(
        'backup',
        '백업 안내',
        importance: Importance.high,
        priority: Priority.high,
        styleInformation: BigTextStyleInformation(''),
      ),
    ),
  );
}

Future<void> askNotificationPermission() async {
  await _prepare();
  await _notifications
      .resolvePlatformSpecificImplementation<
        AndroidFlutterLocalNotificationsPlugin
      >()
      ?.requestNotificationsPermission();
}

@pragma('vm:entry-point')
void backgroundMain() {
  Workmanager().executeTask((_, _) async {
    WidgetsFlutterBinding.ensureInitialized();
    try {
      final dir = await getApplicationDocumentsDirectory();
      final store = await Store.open(dir.path);
      await showNotice(await Server(store).tick());
    } catch (_) {
      // 다음 주기에 다시 한다.
    }
    return true;
  });
}

/// 하나는 인터넷이 될 때만 돌아서 백업을 맡고,
/// 하나는 늘 돌아서 인터넷이 오래 끊긴 것을 알아챈다.
Future<void> scheduleBackground() async {
  await Workmanager().initialize(backgroundMain);
  await Workmanager().registerPeriodicTask(
    'backup',
    'backup',
    frequency: const Duration(hours: 6),
    constraints: Constraints(networkType: NetworkType.connected),
    existingWorkPolicy: ExistingPeriodicWorkPolicy.update,
  );
  await Workmanager().registerPeriodicTask(
    'watch',
    'watch',
    frequency: const Duration(hours: 12),
    existingWorkPolicy: ExistingPeriodicWorkPolicy.update,
  );
}
