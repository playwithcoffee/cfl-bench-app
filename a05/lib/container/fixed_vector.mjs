export class FixedVector {
    #items;
    #size = 0;
    #busy = false;
    constructor(capacity) {
        if (!Number.isInteger(capacity) || capacity < 0)
            throw new RangeError();
        this.#items = new Array(capacity);
    }
    get size() {
        return this.#size;
    }
    get capacity() {
        return this.#items.length;
    }
    get full() {
        return this.#size === this.capacity;
    }
    get empty() {
        return !this.#size;
    }
    at(i) {
        if (!Number.isInteger(i) || i < 0 || i >= this.#size)
            throw new RangeError();
        return this.#items[i];
    }
    tryPush(value) {
        if (this.#busy || this.full)
            return false;
        this.#items[this.#size++] = value;
        return true;
    }
    tryEmplaceBack(make) {
        if (this.#busy || this.full)
            return false;
        this.#busy = true;
        try {
            const value = make();
            this.#items[this.#size++] = value;
            return true;
        }
        finally {
            this.#busy = false;
        }
    }
    popBack() {
        if (this.#busy || this.empty)
            return false;
        this.#items[--this.#size] = undefined;
        return true;
    }
    clear() {
        if (this.#busy)
            throw new Error('busy');
        this.#items.fill(undefined, 0, this.#size);
        this.#size = 0;
    }
}
