import type { OfflineStore, OutboxEntry, StoredAnswer } from "@/offline/types";

/** The storage of a device (H2) in plain memory; jsdom has no IndexedDB. */
export function memoryStore(): OfflineStore & { all: Map<string, StoredAnswer> } {
  const answers = new Map<string, StoredAnswer>();
  const outbox = new Map<string, OutboxEntry>();
  return {
    all: answers,
    answer: (path) => Promise.resolve(answers.get(path)),
    answers: () => Promise.resolve([...answers.values()]),
    putAnswer: (answer) => {
      answers.set(answer.path, structuredClone(answer));
      return Promise.resolve();
    },
    dropAnswer: (path) => {
      answers.delete(path);
      return Promise.resolve();
    },
    clearAnswers: () => {
      answers.clear();
      return Promise.resolve();
    },
    entries: () => Promise.resolve([...outbox.values()].sort((a, b) => a.at - b.at)),
    putEntry: (entry) => {
      outbox.set(entry.id, structuredClone(entry));
      return Promise.resolve();
    },
    dropEntry: (id) => {
      outbox.delete(id);
      return Promise.resolve();
    },
  };
}
