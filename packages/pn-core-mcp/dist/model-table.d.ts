export declare const MODEL_TABLE_START = "<!-- model-table:start (generated from HARNESS_MODEL_CATALOG; npm run sync:model-tables) -->";
export declare const MODEL_TABLE_END = "<!-- model-table:end -->";
export declare function renderHarnessModelTable(): string;
/** Replace the marked block in `doc`; returns undefined when the markers are missing. */
export declare function replaceModelTable(doc: string): string | undefined;
