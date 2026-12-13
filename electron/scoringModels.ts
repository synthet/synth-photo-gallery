import { FALLBACK_MODEL_SORT_OPTIONS, STATIC_SORT_OPTIONS, type SortOption } from './scoringSortOptions';
export { FALLBACK_MODEL_SORT_OPTIONS } from './scoringSortOptions';
export type { SortOption } from './scoringSortOptions';
import fs from 'fs';
import path from 'path';
import type { ApiService } from './apiService';
import {
    modelSortKey,
} from './sortColumns';

export interface ScoringModelApiEntry {
    name: string;
    enabled: boolean;
    shadow: boolean;
}

export interface ScoringModelsApiResponse {
    models: ScoringModelApiEntry[];
    count: number;
}

export interface ScoringModelInfo {
    name: string;
    label: string;
    sortKey: string;
    source: 'legacy' | 'model_scores';
    isShadow: boolean;
}

/** Not registered in the live backend pipeline; never show in the sort dropdown. */
export const SORT_EXCLUDED_MODEL_NAMES = new Set([
    'qpt_v2',
    'koniq',
    'paq2piq',
    'musiq',
    'qalign',
]);

/** Auxiliary scores outside scoring.models fusion — always sortable when present. */
export const AUXILIARY_SCORE_MODELS = ['clip_quality_v0'] as const;

/** Registered model names when config does not list them (matches backend registry defaults). */
export const REGISTERED_MODEL_NAMES = [
    'spaq',
    'ava',
    'liqe',
    'topiq',
    'arniqa',
    'cursor',
    'claude',
] as const;

const SCORE_LABELS: Record<string, string> = {
    arniqa: 'ARNIQA',
    topiq: 'TOPIQ-NR',
    cursor: 'Cursor (LLM)',
    claude: 'Claude (LLM)',
    liqe: 'LIQE',
    spaq: 'SPAQ',
    ava: 'AVA',
    paq2piq: 'PAQ2PIQ',
    koniq: 'KonIQ',
    clip_quality_v0: 'CLIP Quality',
    general: 'General Score',
    technical: 'Technical Score',
    aesthetic: 'Aesthetic Score',
};

type ModelMembership = { enabled?: boolean; shadow?: boolean };

function isSortableModelName(name: string): boolean {
    return !SORT_EXCLUDED_MODEL_NAMES.has(name);
}

function modelLabel(name: string, isShadow: boolean): string {
    const base = SCORE_LABELS[name] ?? name.toUpperCase();
    return isShadow ? `${base} (shadow)` : base;
}

/** Production models only (enabled, not shadow) — matches backend registry. */
function isProductionApiModel(m: ScoringModelApiEntry): boolean {
    return m.enabled && !m.shadow;
}

function isProductionMembership(membership: ModelMembership | undefined): boolean {
    if (!membership) return true;
    if (membership.shadow === true) return false;
    return membership.enabled !== false;
}

export function buildModelInfosFromApi(models: ScoringModelApiEntry[]): ScoringModelInfo[] {
    return models
        .filter(isProductionApiModel)
        .filter((m) => isSortableModelName(m.name))
        .map((m) => ({
            name: m.name,
            label: modelLabel(m.name, false),
            sortKey: modelSortKey(m.name),
            source: 'model_scores',
            isShadow: false,
        } satisfies ScoringModelInfo))
        .sort((a, b) => a.label.localeCompare(b.label));
}

export function buildModelInfosFromConfig(
    scoringModels: Record<string, ModelMembership>,
): ScoringModelInfo[] {
    const names = new Set<string>(REGISTERED_MODEL_NAMES);
    for (const name of Object.keys(scoringModels)) {
        names.add(name);
    }

    const infos: ScoringModelInfo[] = [];
    for (const name of names) {
        if (!isSortableModelName(name)) continue;
        const membership = scoringModels[name];
        if (!isProductionMembership(membership)) continue;
        infos.push({
            name,
            label: modelLabel(name, false),
            sortKey: modelSortKey(name),
            source: 'model_scores',
            isShadow: false,
        });
    }
    return infos.sort((a, b) => a.label.localeCompare(b.label));
}

export function buildSortOptions(modelInfos: ScoringModelInfo[]): SortOption[] {
    const auxiliary: SortOption[] = AUXILIARY_SCORE_MODELS.map((name) => ({
        value: modelSortKey(name),
        label: modelLabel(name, false),
        group: 'model' as const,
    }));
    return [
        ...STATIC_SORT_OPTIONS,
        ...modelInfos.map((m) => ({
            value: m.sortKey,
            label: m.label,
            group: 'model' as const,
        })),
        ...auxiliary.filter((opt) => !modelInfos.some((m) => m.sortKey === opt.value)),
    ];
}

/** Union by model name; config/registry list wins over API for duplicates. */
export function mergeProductionModelInfos(
    fromConfig: ScoringModelInfo[],
    fromApi: ScoringModelInfo[],
): ScoringModelInfo[] {
    const byName = new Map<string, ScoringModelInfo>();
    for (const m of fromConfig) byName.set(m.name, m);
    for (const m of fromApi) {
        if (!byName.has(m.name)) byName.set(m.name, m);
    }
    return [...byName.values()].sort((a, b) => a.label.localeCompare(b.label));
}

export function readBackendConfigScoringModels(projectRoot: string): Record<string, ModelMembership> | null {
    try {
        const configPath = ['synth-photo-engine', 'image-scoring-pipeline']
            .map((name) => path.resolve(projectRoot, '..', name, 'config.json'))
            .find((p) => fs.existsSync(p));
        if (!configPath) return null;
        const raw = JSON.parse(fs.readFileSync(configPath, 'utf8')) as {
            scoring?: { models?: Record<string, ModelMembership> };
        };
        return raw.scoring?.models ?? {};
    } catch {
        return null;
    }
}

export async function resolveSortOptions(
    apiService: ApiService,
    projectRoot: string,
): Promise<SortOption[]> {
    const configSection = readBackendConfigScoringModels(projectRoot) ?? {};
    const fromConfig = buildModelInfosFromConfig(configSection);

    let fromApi: ScoringModelInfo[] = [];
    try {
        if (await apiService.isAvailable()) {
            const response = await apiService.getScoringModels();
            fromApi = buildModelInfosFromApi(response.models.filter(isProductionApiModel));
        }
    } catch {
        // API optional; config/registry defaults still apply
    }

    const merged = mergeProductionModelInfos(fromConfig, fromApi);
    if (merged.length > 0) {
        return buildSortOptions(merged);
    }

    return [...FALLBACK_MODEL_SORT_OPTIONS];
}

export function isSortKeyInOptions(sortBy: string | undefined, options: SortOption[]): boolean {
    if (!sortBy) return false;
    return options.some((o) => o.value === sortBy);
}

export function normalizeSortBy(
    sortBy: string | undefined,
    options: SortOption[],
    fallback = 'score_general',
): string {
    if (sortBy && isSortKeyInOptions(sortBy, options)) return sortBy;
    return fallback;
}
