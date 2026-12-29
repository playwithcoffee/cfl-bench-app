export class RingBuffer {
    #items;
    #head = 0;
    #size = 0;
    #busy = false;
    constructor(capacity) {
        if (!Number.isInteger(capacity) || capacity <= 0)
            throw new RangeError();
        this.#items = new Array(capacity);
    }
    get capacity() {
        return this.#items.length;
    }
    get size() {
        return this.#size;
    }
    get full() {
        return this.#size === this.capacity;
    }
    get empty() {
        return !this.#size;
    }
    tryFront() {
        return this.#items[this.#head];
    }
    #append(value) {
        this.#items[(this.#head + this.#size) % this.capacity] = value;
        this.#size++;
        return true;
    }
    tryPush(value) {
        return !this.#busy && !this.full && this.#append(value);
    }
    tryEmplace(make) {
        if (this.#busy || this.full)
            return false;
        this.#busy = true;
        try {
            return this.#append(make());
        }
        finally {
            this.#busy = false;
        }
    }
    tryPopFront() {
        if (this.#busy || this.empty)
            return false;
        this.#items[this.#head] = undefined;
        this.#head = (this.#head + 1) % this.capacity;
        this.#size--;
        return true;
    }
    clear() {
        if (this.#busy)
            throw new Error('busy');
        while (this.tryPopFront()) { }
    }
}
