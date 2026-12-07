let databasePromise;

function openDrafts() {
  if (!databasePromise) {
    databasePromise = new Promise((resolve, reject) => {
      const request = indexedDB.open("desaynclaw-garment-drafts", 1);
      request.onupgradeneeded = () => {
        const drafts = request.result.createObjectStore("drafts", { keyPath: ["owner", "id"] });
        drafts.createIndex("owner", "owner");
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    }).catch(error => {
      databasePromise = null;
      throw error;
    });
  }
  return databasePromise;
}

async function transactDrafts(mode, operation) {
  const database = await openDrafts();
  return new Promise((resolve, reject) => {
    const transaction = database.transaction("drafts", mode);
    const request = operation(transaction.objectStore("drafts"));
    transaction.oncomplete = () => resolve(request.result);
    transaction.onabort = () => reject(transaction.error || request.error || new Error("Could not access drafts."));
  });
}

export async function listGarmentPairDrafts(owner) {
  const drafts = await transactDrafts("readonly", store => store.index("owner").getAll(owner));
  const now = Date.now();
  const expired = drafts.filter(draft => Date.parse(draft.expires_at) <= now);
  await Promise.all(expired.map(draft => deleteGarmentPairDraft(owner, draft.id)));
  return drafts.filter(draft => Date.parse(draft.expires_at) > now);
}

export function saveGarmentPairDraft(draft) {
  return transactDrafts("readwrite", store => store.put(draft));
}

export function deleteGarmentPairDraft(owner, id) {
  return transactDrafts("readwrite", store => store.delete([owner, id]));
}
