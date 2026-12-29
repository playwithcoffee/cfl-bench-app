export class ScratchArena {
    #storage;
    #records;
    #alignment;
    #used = 0;
    #live = 0;
    #busy = false;
    #epoch = {};
    constructor(bytes, objects, maxAlignment) {
        if (!Number.isSafeInteger(bytes) ||
            bytes < 0 ||
            !Number.isInteger(objects) ||
            objects < 0 ||
            !power(maxAlignment))
            throw new RangeError();
        this.#records = new Array(objects);
        this.#storage = new Uint8Array(bytes);
        this.#alignment = maxAlignment;
    }
    get byteCapacity() {
        return this.#storage.length;
    }
    get objectCapacity() {
        return this.#records.length;
    }
    get usedBytes() {
        return this.#used;
    }
    get liveObjects() {
        return this.#live;
    }
    tryEmplace(size, alignment, make, destroy) {
        if (this.#busy ||
            this.#live === this.objectCapacity ||
            !Number.isSafeInteger(size) ||
            size <= 0 ||
            !power(alignment) ||
            alignment > this.#alignment)
            return;
        const offset = Math.ceil(this.#used / alignment) * alignment;
        if (size > this.byteCapacity - offset)
            return;
        this.#busy = true;
        try {
            const epoch = this.#epoch;
            const current = () => this.#epoch === epoch;
            const value = make(this.#storage.subarray(offset, offset + size));
            const lease = {
                offset,
                get value() {
                    if (!current())
                        throw new ReferenceError('expired');
                    return value;
                },
            };
            this.#records[this.#live++] = destroy ? () => destroy(value) : undefined;
            this.#used = offset + size;
            return lease;
        }
        finally {
            this.#busy = false;
        }
    }
    reset() {
        if (this.#busy)
            throw new Error('busy');
        this.#busy = true;
        const errors = [];
        try {
            for (let i = this.#live - 1; i >= 0; i--) {
                const dispose = this.#records[i];
                this.#records[i] = undefined;
                try {
                    dispose?.();
                }
                catch (e) {
                    errors.push(e);
                }
            }
        }
        finally {
            this.#epoch = {};
            this.#used = this.#live = 0;
            this.#busy = false;
        }
        if (errors.length)
            throw new AggregateError(errors);
    }
}
function power(n) {
    return Number.isInteger(n) && n > 0 && n <= 0x40000000 && (n & (n - 1)) === 0;
}
