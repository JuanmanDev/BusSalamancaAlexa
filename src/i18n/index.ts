import { es, type Messages } from './es.js';
import { en } from './en.js';
import { fr } from './fr.js';
import { de } from './de.js';
import { it } from './it.js';
import { pt } from './pt.js';

export { es, type Messages };

const LANGUAGES: Record<string, Messages> = { es, en, fr, de, it, pt };

/** The texts for a request's locale ("en-GB" → English); Spanish for anything else. */
export function messagesFor(locale: string | undefined): Messages {
    return LANGUAGES[(locale ?? '').slice(0, 2).toLowerCase()] ?? es;
}

/** Cards and screens show text, not SSML. */
export function plainText(speech: string): string {
    return speech.replace(/<\/?lang[^>]*>/g, '');
}
