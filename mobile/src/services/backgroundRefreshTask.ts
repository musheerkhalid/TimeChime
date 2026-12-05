import * as BackgroundTask from 'expo-background-task';
import * as TaskManager from 'expo-task-manager';
import { loadSettings } from './settingsStorage';

export const TIMECHIME_REPLENISH_TASK = 'timechime-replenish-rolling-queue';

TaskManager.defineTask(TIMECHIME_REPLENISH_TASK, async () => {
  try {
    const settings = await loadSettings();
    const { rescheduleBackgroundChimes } = await import('./notificationScheduler');
    await rescheduleBackgroundChimes(settings, new Date());
    return BackgroundTask.BackgroundTaskResult.Success;
  } catch {
    return BackgroundTask.BackgroundTaskResult.Failed;
  }
});

export async function syncBackgroundRefreshTask(shouldEnable: boolean): Promise<void> {
  try {
    const taskManagerAvailable = await TaskManager.isAvailableAsync();
    if (!taskManagerAvailable) return;

    const isRegistered = await TaskManager.isTaskRegisteredAsync(TIMECHIME_REPLENISH_TASK);

    if (shouldEnable) {
      const status = await BackgroundTask.getStatusAsync();
      if (status !== BackgroundTask.BackgroundTaskStatus.Available) {
        return;
      }
      if (!isRegistered) {
        await BackgroundTask.registerTaskAsync(TIMECHIME_REPLENISH_TASK, {
          minimumInterval: 60,
        });
      }
    } else if (isRegistered) {
      await BackgroundTask.unregisterTaskAsync(TIMECHIME_REPLENISH_TASK);
    }
  } catch {
    // Gracefully ignore in Expo Go or unsupported environments
  }
}
