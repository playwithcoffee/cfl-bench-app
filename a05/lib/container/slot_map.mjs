export class SlotMap {
    #values;
    // Zero generation marks permanent retirement. Occupancy is independent of payload.
    #generation;
    #occupied;
    #max;
    #epoch;
    #size = 0;
    #retired = 0;
    #busy = false;
    #first = 0;
    constructor(tag, capacity, epoch, bits = 32) {
        if (typeof tag !== 'symbol' ||
            typeof epoch !== 'bigint' ||
            epoch <= 0n ||
            epoch >= 1n << 64n ||
            !Number.isInteger(capacity) ||
            capacity < 1 ||
            ![8, 16, 32, 64].includes(bits))
            throw new RangeError();
        this.#epoch = epoch;
        this.#max = (1n << BigInt(bits)) - 1n;
        this.#values = new Array(capacity);
        this.#generation = new BigUint64Array(capacity).fill(1n);
        this.#occupied = new Uint8Array(capacity);
    }
    get size() {
        return this.#size;
    }
    get capacity() {
        return this.#values.length;
    }
    get ownerEpoch() {
        return this.#epoch;
    }
    get retired() {
        return this.#retired;
    }
    get available() {
        return this.capacity - this.#size - this.#retired;
    }
    tryEmplace(make) {
        if (this.#busy || !this.available)
            return;
        let i = this.#first;
        while (this.#occupied[i] || this.#generation[i] === 0n)
            i++;
        this.#busy = true;
        try {
            const h = Object.freeze({
                ownerEpoch: this.#epoch,
                slot: i,
                generation: this.#generation[i],
            });
            const value = make();
            this.#values[i] = value;
            this.#occupied[i] = 1;
            this.#size++;
            this.#first = i + 1;
            return h;
        }
        finally {
            this.#busy = false;
        }
    }
    #index(h) {
        if (!h)
            return -1;
        const { ownerEpoch, slot, generation } = h;
        return ownerEpoch === this.#epoch &&
            Number.isInteger(slot) &&
            this.#occupied[slot] === 1 &&
            this.#generation[slot] === generation
            ? slot
            : -1;
    }
    has(h) {
        return this.#index(h) >= 0;
    }
    tryGet(h) {
        return this.#values[this.#index(h)];
    }
    #expire(i) {
        this.#values[i] = undefined;
        this.#occupied[i] = 0;
        this.#size--;
        const g = this.#generation[i];
        if (g === this.#max) {
            this.#generation[i] = 0n;
            this.#retired++;
        }
        else {
            this.#generation[i] = g + 1n;
            this.#first = Math.min(i, this.#first);
        }
    }
    tryErase(h) {
        if (this.#busy)
            return false;
        const i = this.#index(h);
        if (i < 0)
            return false;
        this.#expire(i);
        return true;
    }
    clear() {
        if (this.#busy)
            throw new Error('busy');
        for (let i = 0; this.#size; i++)
            if (this.#occupied[i])
                this.#expire(i);
    }
}
