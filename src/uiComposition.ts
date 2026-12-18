// Resolves Steam's useUIComposition hook across webpack and ESModule Steam builds.
// After the Nov 2026 ESModule Steam / Decky Loader 4 switch the hook lives in module
// scope (findVar), not as a webpack export. Without it the overlay DOM stays mounted
// but gamescope never composites Steam UI above the running game.

import {
    findModuleChild,
    findModuleExport,
    findVar,
} from "@decky/ui";
import type { VFC } from "react";
import { logger } from "./Logger";

/**
 * Controls how Gamescope renders the GamepadUI window when a game is running.
 * Extra values after OverlayKeyboard exist on newer Steam builds; Opaque stays 3.
 */
export enum UIComposition {
    Hidden = 0,
    Notification = 1,
    Overlay = 2,
    Opaque = 3,
    OverlayKeyboard = 4,
    OverlayQAM = 5,
    OverlayKeyboard1 = 6,
}

type CompositionHook = (composition: UIComposition) => void;

function functionSource(value: unknown): string {
    if (typeof value !== "function") return "";
    try {
        return Function.prototype.toString.call(value);
    } catch {
        return "";
    }
}

function isCompositionHook(value: unknown): value is CompositionHook {
    const src = functionSource(value);
    return (
        src.includes("AddMinimumCompositionStateRequest") &&
        src.includes("ChangeMinimumCompositionStateRequest") &&
        src.includes("RemoveMinimumCompositionStateRequest") &&
        !src.includes("m_mapCompositionStateRequests")
    );
}

function resolveUseUIComposition(): CompositionHook | undefined {
    // ESModule Steam (Decky UI 5+): hook is a module-scope var, not an export.
    try {
        if (typeof findVar === "function") {
            const fromScope = findVar((value: unknown) => isCompositionHook(value));
            if (isCompositionHook(fromScope)) {
                logger.info("UIComposition", "Resolved useUIComposition via findVar");
                return fromScope;
            }
        }
    } catch (error) {
        logger.warn("UIComposition", `findVar lookup failed: ${error}`);
    }

    // Prefer export-level lookup when available.
    try {
        if (typeof findModuleExport === "function") {
            const fromExport = findModuleExport((value: unknown) => isCompositionHook(value));
            if (isCompositionHook(fromExport)) {
                logger.info("UIComposition", "Resolved useUIComposition via findModuleExport");
                return fromExport;
            }
        }
    } catch (error) {
        logger.warn("UIComposition", `findModuleExport lookup failed: ${error}`);
    }

    // Legacy webpack Steam / older @decky/ui: walk module children.
    try {
        if (typeof findModuleChild === "function") {
            const fromChild = findModuleChild((module: unknown) => {
                if (typeof module !== "object" || module == null) return undefined;
                for (const prop in module as Record<string, unknown>) {
                    const candidate = (module as Record<string, unknown>)[prop];
                    if (isCompositionHook(candidate)) return candidate;
                }
                return undefined;
            });
            if (isCompositionHook(fromChild)) {
                logger.info("UIComposition", "Resolved useUIComposition via findModuleChild");
                return fromChild;
            }
        }
    } catch (error) {
        logger.warn("UIComposition", `findModuleChild lookup failed: ${error}`);
    }

    logger.error(
        "UIComposition",
        "useUIComposition not found — overlay will not appear over running games",
    );
    return undefined;
}

let resolvedHook: CompositionHook | undefined;
let resolveAttempted = false;

function ensureHook(): CompositionHook | undefined {
    if (!resolveAttempted) {
        resolveAttempted = true;
        resolvedHook = resolveUseUIComposition();
    }
    return resolvedHook;
}

/**
 * Forwards to Steam's real composition hook when available.
 * Resolve once before first paint of CompositionRequest so hook order stays stable.
 */
export const useUIComposition: CompositionHook = (composition) => {
    ensureHook()?.(composition);
};

export const hasUICompositionHook = (): boolean => ensureHook() != null;

/** Mount while visible; unmount releases Steam's minimum composition request. */
export const CompositionRequest: VFC<{ level: UIComposition }> = ({ level }) => {
    useUIComposition(level);
    return null;
};
