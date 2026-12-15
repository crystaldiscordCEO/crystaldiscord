const HASH_LENGTH = 7;

const nameOf = (value: string) => {
    const token = value.split(" ", 1)[0];
    const cut = token.length - HASH_LENGTH;
    return cut > 0 && token[cut] === "_" && /^[\w-]+$/.test(token) ? token.slice(0, cut) : "";
};

export function restoreClassNames(exports: any) {
    if (!exports || typeof exports !== "object" || Array.isArray(exports)) return;
    const fields = Object.values(Object.getOwnPropertyDescriptors(exports));
    if (!fields.length || typeof fields[0].value !== "string") return;
    const values = fields.map((field) => field.value);
    if (!values.every((value) => typeof value === "string")) return;
    for (const value of values) {
        const name = nameOf(value);
        if (!name || name in exports) continue;
        try {Object.defineProperty(exports, name, {value, configurable: true, writable: true, enumerable: false});}
        catch {return;}
    }
}
