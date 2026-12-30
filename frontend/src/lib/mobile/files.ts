import { Directory, Encoding, Filesystem } from '@capacitor/filesystem';
import { Share } from '@capacitor/share';
import { toast } from 'sonner';
import { tx } from '../i18n';

/** A WebView ignores <a download>, so the phone uses Android's share sheet. */
export async function exportConversations(json: string): Promise<void> {
  try {
    const { uri } = await Filesystem.writeFile({
      path: `openjarvis-export-${new Date().toISOString().slice(0, 10)}.json`,
      data: json, directory: Directory.Cache, encoding: Encoding.UTF8,
    });
    await Share.share({ title: tx('OpenJarvis conversations'), files: [uri] });
  } catch (e) {
    if (!/cancel/i.test(String((e as Error)?.message))) toast.error(tx('Could not export the conversations.'));
  }
}
