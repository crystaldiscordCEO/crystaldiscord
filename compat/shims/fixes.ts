interface Fix {name: string; version: string; edits: Array<[string, string]>}

const FIXES: Fix[] = [{
    name: "BetterAnimations",
    version: "2.1.15",
    edits: [
        ["const autoRef = (0, react.useRef)(toPositionAlign(floating.props.placement));", "const original = floating.props;\n\t\tconst autoRef = (0, react.useRef)(toPositionAlign(original.placement));"],
        ["children: ({ ref, ...props }) => floating.props.children({", "children: ({ ref, ...props }) => original.children({"],
        ["return floating.props.renderLayer(props);", "return original.renderLayer(props);"],
        ["if (typeof moduleToPatch !== \"object\" || typeof functionName !== \"string\") throw new Error(\"Module received by Patcher is unresolved or invalid\");", "if (!moduleToPatch || typeof moduleToPatch !== \"object\" || typeof functionName !== \"string\") return void console.warn(\"[BetterAnimations] пропущена анимация: \" + moduleId + \" / \" + functionName);"]
    ]
}];

export function fixSource(meta: Record<string, any>, source: string) {
    const fix = FIXES.find((item) => item.name === meta.name && item.version === meta.version);
    if (!fix) return source;
    return fix.edits.reduce((text, [from, to]) => text.split(from).join(to), source);
}
