const ignore = () => {};
export default new Proxy({openDialog: async () => ({error: "openDialog недоступно в CrystalDiscord"}), allowPreloadOverride: {get: async () => false, set: async () => {}, toggle: async () => {}}} as Record<string, any>, {
    get: (target, key: string) => target[key] ?? ignore
});
