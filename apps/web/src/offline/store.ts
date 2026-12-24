import type { OfflineStore, OutboxEntry, StoredAnswer } from "./types";

const DATABASE = "hakerl-offline";
const ANSWERS = "answers";
const OUTBOX = "outbox";

function open(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DATABASE, 1);
    request.onupgradeneeded = () => {
      request.result.createObjectStore(ANSWERS, { keyPath: "path" });
      request.result.createObjectStore(OUTBOX, { keyPath: "id" });
    };
    request.onsuccess = () => {
      const database = request.result;
      // Another tab with a newer version may go on.
      database.onversionchange = () => {
        database.close();
      };
      resolve(database);
    };
    request.onerror = () => {
      reject(request.error ?? new Error("The storage of the browser cannot be opened"));
    };
  });
}

/** Answers and outbox in the IndexedDB of the browser (H2). */
export function browserStore(): OfflineStore {
  let database: Promise<IDBDatabase> | null = null;
  const run = async <T>(
    name: string,
    mode: IDBTransactionMode,
    work: (store: IDBObjectStore) => IDBRequest<T>,
  ): Promise<T> => {
    database ??= open();
    let opened: IDBDatabase;
    try {
      opened = await database;
    } catch (error) {
      database = null;
      throw error;
    }
    return new Promise((resolve, reject) => {
      const transaction = opened.transaction(name, mode);
      const request = work(transaction.objectStore(name));
      // Kept only once the transaction is through: an entry of the outbox must not get lost.
      transaction.oncomplete = () => {
        resolve(request.result);
      };
      transaction.onabort = transaction.onerror = () => {
        reject(transaction.error ?? new Error("The storage of the browser refused"));
      };
    });
  };
  return {
    answer: (path) =>
      run(ANSWERS, "readonly", (store) => store.get(path) as IDBRequest<StoredAnswer | undefined>),
    answers: () =>
      run(ANSWERS, "readonly", (store) => store.getAll() as IDBRequest<StoredAnswer[]>),
    putAnswer: async (answer) => {
      await run(ANSWERS, "readwrite", (store) => store.put(answer));
    },
    dropAnswer: async (path) => {
      await run(ANSWERS, "readwrite", (store) => store.delete(path));
    },
    clearAnswers: async () => {
      await run(ANSWERS, "readwrite", (store) => store.clear());
    },
    entries: async () =>
      (await run(OUTBOX, "readonly", (store) => store.getAll() as IDBRequest<OutboxEntry[]>)).sort(
        (a, b) => a.at - b.at,
      ),
    putEntry: async (entry) => {
      await run(OUTBOX, "readwrite", (store) => store.put(entry));
    },
    dropEntry: async (id) => {
      await run(OUTBOX, "readwrite", (store) => store.delete(id));
    },
  };
}
