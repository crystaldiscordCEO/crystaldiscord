const data = new Map<string, string>();

export default class WebpackCache {
    static get(id: string) {return data.get(id) as string;}
    static set(id: string, moduleId: string) {data.set(id, moduleId);}
    static getIdFromStack(): string | undefined {return undefined;}
}
