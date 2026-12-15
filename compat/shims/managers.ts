import Store from "@stores/base";

declare const __CRYSTAL__: any;

export class AddonList extends Store {
    addonList: any[] = [];
    state: Record<string, boolean> = {};
    addonFolder: string;
    prefix: string;

    constructor(prefix: string, folder: string) {
        super();
        this.prefix = prefix;
        this.addonFolder = folder;
    }

    resolveAddon(value: any) {
        if (value && typeof value === "object") return value;
        return this.addonList.find((item) => item.id === value || item.name === value || item.filename === value || item.filename === value + ".plugin.js");
    }
    isLoaded(value: any) {return !!this.resolveAddon(value);}
    isEnabled(value: any) {
        const addon = this.resolveAddon(value);
        return !!addon && !!this.state[addon.id];
    }
    enableAddon(value: any) {this.#toggle(value, true);}
    disableAddon(value: any) {this.#toggle(value, false);}
    toggleAddon(value: any) {this.#toggle(value, !this.isEnabled(value));}
    async reloadAddon(value: any) {
        const addon = this.resolveAddon(value);
        if (addon) await __CRYSTAL__.bridge.reload(this.prefix, addon.filename);
    }
    trigger() {}

    #toggle(value: any, on: boolean) {
        const addon = this.resolveAddon(value);
        if (addon) __CRYSTAL__.bridge.toggle(this.prefix, addon.filename, on);
    }

    put(addon: any, on: boolean) {
        this.addonList = this.addonList.filter((item) => item.filename !== addon.filename).concat(addon);
        this.state[addon.id] = on;
        this.emitChange();
    }
}
