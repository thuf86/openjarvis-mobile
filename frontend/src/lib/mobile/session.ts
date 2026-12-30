import { fetchModels, fetchServerInfo } from '../api';
import { useAppStore } from '../store';

/** Reload what depends on where the app is connected. */
export async function refreshConnection(): Promise<void> {
  const store = useAppStore.getState();
  store.setModelsLoading(true);
  try {
    store.setModels(await fetchModels());
  } catch {
    // Keep the current list; the connection banner already tells the story.
  } finally {
    store.setModelsLoading(false);
  }
  fetchServerInfo().then(store.setServerInfo, () => store.setServerInfo(null));
}
