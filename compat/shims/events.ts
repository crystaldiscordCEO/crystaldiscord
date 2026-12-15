type Listener = (...args: any[]) => any;

export default class EventEmitter {
    static get EventEmitter() {return EventEmitter;}
    static get default() {return EventEmitter;}
    static defaultMaxListeners = 10;

    static once(emitter: EventEmitter, event: PropertyKey) {
        return new Promise<any[]>((resolve) => emitter.once(event, (...args) => resolve(args)));
    }

    #events = new Map<PropertyKey, Array<{callback: Listener; run: Listener;}>>();

    #add(event: PropertyKey, callback: Listener, run: Listener, first = false) {
        const list = this.#events.get(event) ?? [];
        if (first) list.unshift({callback, run});
        else list.push({callback, run});
        this.#events.set(event, list);
        return this;
    }

    #once(event: PropertyKey, callback: Listener, first = false) {
        const run = (...args: any[]) => {
            this.off(event, callback);
            return callback.apply(this, args);
        };
        return this.#add(event, callback, run, first);
    }

    on(event: PropertyKey, callback: Listener) {return this.#add(event, callback, callback);}
    addListener(event: PropertyKey, callback: Listener) {return this.on(event, callback);}
    prependListener(event: PropertyKey, callback: Listener) {return this.#add(event, callback, callback, true);}
    once(event: PropertyKey, callback: Listener) {return this.#once(event, callback);}
    prependOnceListener(event: PropertyKey, callback: Listener) {return this.#once(event, callback, true);}

    off(event: PropertyKey, callback: Listener) {
        const list = this.#events.get(event) ?? [];
        const index = list.findIndex((item) => item.callback === callback);
        if (index >= 0) {
            const next = list.filter((_, i) => i !== index);
            if (next.length) this.#events.set(event, next);
            else this.#events.delete(event);
        }
        return this;
    }
    removeListener(event: PropertyKey, callback: Listener) {return this.off(event, callback);}

    removeAllListeners(event?: PropertyKey) {
        if (event === undefined) this.#events.clear();
        else this.#events.delete(event);
        return this;
    }

    emit(event: PropertyKey, ...args: any[]) {
        const list = this.#events.get(event);
        if (!list?.length) return false;
        for (const {run} of [...list]) {
            try {run.apply(this, args);}
            catch (error) {console.error("[CrystalDiscord] event", event, error);}
        }
        return true;
    }

    listeners(event: PropertyKey) {return (this.#events.get(event) ?? []).map((item) => item.callback);}
    rawListeners(event: PropertyKey) {return (this.#events.get(event) ?? []).map((item) => item.run);}
    listenerCount(event: PropertyKey) {return this.#events.get(event)?.length ?? 0;}
    eventNames() {return [...this.#events.keys()];}
    setMaxListeners() {return this;}
    getMaxListeners() {return 0;}
}
