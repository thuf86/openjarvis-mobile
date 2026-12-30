import { SpeechRecognition } from '@capacitor-community/speech-recognition';
import { TextToSpeech } from '@capacitor-community/text-to-speech';
import { getLanguage, tx } from '../i18n';

/** The phone's own dictation and voices: no server or extra model needed. */

const locale = (): string => (getLanguage() === 'pt-BR' ? 'pt-BR' : 'en-US');

export async function canDictate(): Promise<boolean> {
  try {
    return (await SpeechRecognition.available()).available;
  } catch {
    return false;
  }
}

/** Opens Android's dictation sheet. Resolves to '' when the user gives up. */
export async function dictate(): Promise<string> {
  let status = await SpeechRecognition.checkPermissions();
  if (status.speechRecognition !== 'granted') status = await SpeechRecognition.requestPermissions();
  if (status.speechRecognition !== 'granted') throw new Error(tx('Microphone access denied'));
  try {
    const { matches } = await SpeechRecognition.start({
      language: locale(), maxResults: 1, popup: true, partialResults: false,
      prompt: tx('Speak now'),
    });
    return matches?.[0]?.trim() ?? '';
  } catch {
    // Dismissing the sheet and hearing nothing both reject here.
    return '';
  }
}

/** Android refuses utterances over 4000 characters; cut at sentence ends. */
export function splitForSpeech(text: string, limit = 3000): string[] {
  const parts: string[] = [];
  let rest = text.trim();
  while (rest.length > limit) {
    const window = rest.slice(0, limit);
    const sentence = Math.max(window.lastIndexOf('. '), window.lastIndexOf('! '), window.lastIndexOf('? '), window.lastIndexOf('\n'));
    const cut = sentence > limit / 2 ? sentence + 1 : Math.max(window.lastIndexOf(' '), 0) || limit;
    parts.push(rest.slice(0, cut).trim());
    rest = rest.slice(cut).trim();
  }
  if (rest) parts.push(rest);
  return parts;
}

export async function speak(text: string, isCurrent: () => boolean): Promise<void> {
  for (const part of splitForSpeech(text)) {
    if (!isCurrent()) return;
    await TextToSpeech.speak({ text: part, lang: locale(), category: 'playback' });
  }
}

export const stopSpeaking = (): void => {
  TextToSpeech.stop().catch(() => {});
};
