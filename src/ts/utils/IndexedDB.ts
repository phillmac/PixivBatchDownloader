// 封装操作 IndexedDB 的一些公共方法，仅满足本程序使用，并不完善
class IndexedDB {
  public db: IDBDatabase | undefined

  public async open(
    DBName: string,
    DBVer: number,
    onUpgrade?: (db: IDBDatabase) => void
  ) {
    return new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open(DBName, DBVer)

      request.onupgradeneeded = (ev) => {
        if (onUpgrade) {
          onUpgrade(request.result)
        }
      }

      request.onsuccess = (ev) => {
        this.db = request.result
        resolve(request.result)
      }

      request.onerror = (ev) => {
        console.error('open indexDB failed')
        console.trace()
        reject(ev)
      }
    })
  }

  /** 新记录只有在完整事务提交后才可被当作持久断点；请求成功后仍可能中止。 */
  public async add(storeNames: string, data: object) {
    return new Promise<void>((resolve, reject) => {
      if (this.db === undefined) {
        reject('Database is not defined')
        return
      }
      const transaction = this.db.transaction(storeNames, 'readwrite', {
        durability: 'strict',
      })
      transaction.oncomplete = () => resolve()
      transaction.onerror = (ev) => reject(ev)
      transaction.onabort = (ev) => reject(ev)
      transaction.objectStore(storeNames).add(data)
    })
  }

  public async put(storeNames: string, data: object) {
    return new Promise((resolve, reject) => {
      if (this.db === undefined) {
        reject('Database is not defined')
        return
      }
      const r = this.db
        .transaction(storeNames, 'readwrite')
        .objectStore(storeNames)
        .put(data)
      r.onsuccess = (ev) => {
        resolve(ev)
      }
      r.onerror = (ev) => {
        console.error('put failed')
        console.trace()
        reject(ev)
      }
    })
  }

  /** Atomically put records only while the guard key still exists in the shared database. */
  public async putManyIfPresent(
    entries: Array<{ storeName: string; data: object }>,
    guardStoreName: string,
    guardKey: IDBValidKey
  ): Promise<boolean> {
    return new Promise<boolean>((resolve, reject) => {
      if (this.db === undefined) {
        reject('Database is not defined')
        return
      }
      const stores = [
        ...new Set([
          guardStoreName,
          ...entries.map((entry) => entry.storeName),
        ]),
      ]
      const transaction = this.db.transaction(stores, 'readwrite')
      let present = false
      transaction.oncomplete = () => resolve(present)
      transaction.onerror = (ev) => {
        console.error('putManyIfPresent failed')
        console.trace()
        reject(ev)
      }
      transaction.onabort = (ev) => reject(ev)
      const guard = transaction.objectStore(guardStoreName).get(guardKey)
      guard.onsuccess = () => {
        if (!guard.result) return
        present = true
        for (const entry of entries) {
          transaction.objectStore(entry.storeName).put(entry.data)
        }
      }
      guard.onerror = (ev) => reject(ev)
    })
  }

  /** Atomically put records spanning one or more object stores. */
  public async putMany(
    entries: Array<{ storeName: string; data: object }>
  ): Promise<void> {
    return new Promise<void>((resolve, reject) => {
      if (this.db === undefined) {
        reject('Database is not defined')
        return
      }
      const stores = [...new Set(entries.map((entry) => entry.storeName))]
      const transaction = this.db.transaction(stores, 'readwrite')
      transaction.oncomplete = () => resolve()
      transaction.onerror = (ev) => {
        console.error('putMany failed')
        console.trace()
        reject(ev)
      }
      transaction.onabort = (ev) => reject(ev)
      for (const entry of entries) {
        transaction.objectStore(entry.storeName).put(entry.data)
      }
    })
  }

  /** Atomically read records spanning one or more object stores. */
  public async getMany(
    entries: Array<{ storeName: string; key: IDBValidKey }>
  ): Promise<any[]> {
    return new Promise<any[]>((resolve, reject) => {
      if (this.db === undefined) {
        reject('Database is not defined')
        return
      }
      const stores = [...new Set(entries.map((entry) => entry.storeName))]
      const transaction = this.db.transaction(stores, 'readonly')
      const results = new Array(entries.length).fill(null)
      transaction.oncomplete = () => resolve(results)
      transaction.onerror = (ev) => {
        console.error('getMany failed')
        console.trace()
        reject(ev)
      }
      transaction.onabort = (ev) => reject(ev)
      entries.forEach((entry, index) => {
        const request = transaction.objectStore(entry.storeName).get(entry.key)
        request.onsuccess = () => {
          results[index] = request.result ?? null
        }
      })
    })
  }

  /** Atomically delete records spanning one or more object stores. */
  public async deleteMany(
    entries: Array<{ storeName: string; key: IDBValidKey }>
  ): Promise<void> {
    return new Promise<void>((resolve, reject) => {
      if (this.db === undefined) {
        reject('Database is not defined')
        return
      }
      const stores = [...new Set(entries.map((entry) => entry.storeName))]
      const transaction = this.db.transaction(stores, 'readwrite')
      transaction.oncomplete = () => resolve()
      transaction.onerror = (ev) => {
        console.error('deleteMany failed')
        console.trace()
        reject(ev)
      }
      transaction.onabort = (ev) => reject(ev)
      for (const entry of entries) {
        transaction.objectStore(entry.storeName).delete(entry.key)
      }
    })
  }

  /** Atomically clear multiple object stores. */
  public async clearMany(storeNames: string[]): Promise<void> {
    return new Promise<void>((resolve, reject) => {
      if (this.db === undefined) {
        reject('Database is not defined')
        return
      }
      const stores = [...new Set(storeNames)]
      const transaction = this.db.transaction(stores, 'readwrite')
      transaction.oncomplete = () => resolve()
      transaction.onerror = (ev) => {
        console.error('clearMany failed')
        console.trace()
        reject(ev)
      }
      transaction.onabort = (ev) => reject(ev)
      for (const storeName of stores) {
        transaction.objectStore(storeName).clear()
      }
    })
  }

  /** Atomically write records only while a shared guard field still matches. */
  public async putManyIfFieldEquals(
    entries: Array<{ storeName: string; data: object }>,
    guardStoreName: string,
    guardKey: IDBValidKey,
    field: string,
    expected: unknown
  ): Promise<boolean> {
    return new Promise<boolean>((resolve, reject) => {
      if (this.db === undefined) {
        reject('Database is not defined')
        return
      }
      const stores = [
        ...new Set([
          guardStoreName,
          ...entries.map((entry) => entry.storeName),
        ]),
      ]
      const transaction = this.db.transaction(stores, 'readwrite')
      let matched = false
      transaction.oncomplete = () => resolve(matched)
      transaction.onerror = (ev) => {
        console.error('putManyIfFieldEquals failed')
        console.trace()
        reject(ev)
      }
      transaction.onabort = (ev) => reject(ev)
      const guard = transaction.objectStore(guardStoreName).get(guardKey)
      guard.onsuccess = () => {
        const value = guard.result as Record<string, unknown> | undefined
        if (!value || value[field] !== expected) return
        matched = true
        for (const entry of entries) {
          transaction.objectStore(entry.storeName).put(entry.data)
        }
      }
    })
  }

  /** Atomically increment a shared numeric field and clear related stores. */
  public async incrementFieldAndClear(
    guardStoreName: string,
    guardKey: IDBValidKey,
    field: string,
    clearStoreNames: string[]
  ): Promise<number> {
    return new Promise<number>((resolve, reject) => {
      if (this.db === undefined) {
        reject('Database is not defined')
        return
      }
      const stores = [guardStoreName, ...clearStoreNames]
      const transaction = this.db.transaction([...new Set(stores)], 'readwrite')
      let nextValue = 0
      transaction.oncomplete = () => resolve(nextValue)
      transaction.onerror = (ev) => {
        console.error('incrementFieldAndClear failed')
        console.trace()
        reject(ev)
      }
      transaction.onabort = (ev) => reject(ev)
      const guardStore = transaction.objectStore(guardStoreName)
      const guard = guardStore.get(guardKey)
      guard.onsuccess = () => {
        const current = (guard.result || { id: guardKey }) as Record<
          string,
          unknown
        >
        nextValue = Number(current[field] ?? 0) + 1
        guardStore.put({ ...current, [field]: nextValue })
        for (const storeName of new Set(clearStoreNames)) {
          transaction.objectStore(storeName).clear()
        }
      }
    })
  }

  // 向一个存储库中批量添加数据
  public async batchAddData(storeName: string, dataList: any[], key: any) {
    return new Promise<void>(async (resolve, reject) => {
      if (dataList.length === 0) {
        resolve()
      }

      // 获取已存在的 key
      let existedKeys: string[] = (await this.getAllKeys(storeName)) as string[]

      // 使用事务
      const tr = this.db?.transaction(storeName, 'readwrite')
      if (!tr) {
        throw new Error(`transaction ${storeName} is undefined`)
      }
      const store = tr.objectStore(storeName)

      tr.oncomplete = () => {
        resolve()
      }

      tr.onerror = (err) => {
        console.error(err)
        console.trace()
        reject(err)
      }

      for (const data of dataList) {
        await insert(data)
      }

      async function insert(data: any) {
        return new Promise<void>((resolve, reject) => {
          // 如果 key 已存在，则使用 put
          const type: 'add' | 'put' = existedKeys.includes(data[key])
            ? 'put'
            : 'add'

          const request = store[type](data)

          request.onsuccess = () => {
            resolve()
          }

          request.onerror = (err) => {
            reject(err)
          }
        })
      }
    })
  }

  // 如果没有找到对应的记录，则返回 null
  public async get(storeNames: string, key: any, index?: string) {
    return new Promise((resolve, reject) => {
      if (this.db === undefined) {
        reject('Database is not defined')
        return
      }
      const store = this.db
        .transaction(storeNames, 'readonly')
        .objectStore(storeNames)

      let r: IDBRequest<any>

      if (index !== undefined) {
        const i = store.index(index)
        r = i.get(key)
      } else {
        r = store.get(key)
      }

      r.onsuccess = (ev) => {
        const data = r.result
        resolve(data ? data : null)
      }

      r.onerror = (ev) => {
        console.error('get failed')
        console.trace()
        reject(ev)
      }
    })
  }

  public async getAll(storeNames: string) {
    return new Promise((resolve, reject) => {
      if (this.db === undefined) {
        reject('Database is not defined')
        return
      }
      const r = this.db
        .transaction(storeNames, 'readwrite')
        .objectStore(storeNames)
        .getAll()

      r.onsuccess = (ev) => {
        const data = r.result
        if (data) {
          resolve(data)
        }
        resolve(data ? data : null)
      }
      r.onerror = (ev) => {
        console.error('getAll failed')
        console.trace()
        reject(ev)
      }
    })
  }

  public async getAllKeys(storeNames: string) {
    return new Promise((resolve, reject) => {
      if (this.db === undefined) {
        reject('Database is not defined')
        return
      }
      const r = this.db
        .transaction(storeNames, 'readonly')
        .objectStore(storeNames)
        .getAllKeys()

      r.onsuccess = (ev) => {
        const data = r.result
        resolve(data ? data : null)
      }
      r.onerror = (ev) => {
        console.error('getAllKeys failed')
        console.trace()
        reject(ev)
      }
    })
  }

  public async delete(storeNames: string, key: number) {
    return new Promise((resolve, reject) => {
      if (this.db === undefined) {
        reject('Database is not defined')
        return
      }
      const r = this.db
        .transaction(storeNames, 'readwrite')
        .objectStore(storeNames)
        .delete(key)

      r.onsuccess = (ev) => {
        resolve(ev)
      }
      r.onerror = (ev) => {
        console.error('delete failed')
        console.trace()
        reject(ev)
      }
    })
  }

  public async clear(storeNames: string) {
    return new Promise<void>((resolve, reject) => {
      if (this.db === undefined) {
        reject('Database is not defined')
        return
      }
      const r = this.db
        .transaction(storeNames, 'readwrite')
        .objectStore(storeNames)
        .clear()

      r.onsuccess = (ev) => {
        resolve()
      }
      r.onerror = (ev) => {
        console.error('clear failed')
        console.trace()
        reject(ev)
      }
    })
  }

  public async openCursor(
    storeNames: string,
    CB: (c: IDBCursorWithValue | null) => void
  ) {
    return new Promise<void>((resolve, reject) => {
      if (this.db === undefined) {
        reject('Database is not defined')
        return
      }
      const r = this.db
        .transaction(storeNames)
        .objectStore(storeNames)
        .openCursor()

      r.onsuccess = (ev) => {
        CB(r.result)
        resolve() // 这个 resolve 会在 cb 执行一次之后就触发
      }
      r.onerror = (ev) => {
        console.error('openCursor failed')
        console.trace()
        reject(ev)
      }
    })
  }
}

export { IndexedDB }
