import { parseMessage } from '@ghost/protocol/messages';
import { fetchMessageBySequence } from '@ghost/protocol/mirror';
import type { HcsRef, RevealMessage } from '@ghost/protocol/types';

export type Network = 'testnet' | 'mainnet' | 'previewnet';

const TOPIC_ID = /^0\.0\.\d+$/;

export function hcsRef(
  topicId: string,
  sequence: number,
  consensusTimestamp: string,
  network: Network = 'testnet',
): HcsRef {
  if (!TOPIC_ID.test(topicId)) throw new TypeError(`not a Hedera topic ID: ${topicId}`);
  return {
    topicId,
    sequence,
    consensusTimestamp,
    url: `https://hashscan.io/${network}/topic/${topicId}?s=${sequence}`,
  };
}

export interface RevealSource {
  mirrorUrl: string;
  fetch: typeof fetch;
  network: Network;
}

export async function fetchReveal(
  src: RevealSource,
  topicId: string,
  sequence: number,
  id: string,
): Promise<{ message: RevealMessage; ref: HcsRef }> {
  const found = await fetchMessageBySequence(src.mirrorUrl, topicId, sequence, { fetch: src.fetch });
  if (!found) throw new Error(`no message at ${topicId} sequence ${sequence}`);
  const parsed = parseMessage(new TextEncoder().encode(JSON.stringify(found.body)));
  if (!parsed.ok) throw new Error(`reveal at ${topicId} sequence ${sequence} is invalid: ${parsed.reason}`);
  const { message } = parsed;
  if (message.type !== 'reveal' || message.id !== id) {
    throw new Error(`message at ${topicId} sequence ${sequence} is not the reveal for ${id}`);
  }
  return { message, ref: hcsRef(topicId, sequence, found.consensusTimestamp, src.network) };
}
