/** SHA-256 of the lease script in every synthetic vault. The script itself is never run. */
export const SYNTHETIC_LEASE_SCRIPT_SHA256: string

/**
 * Write a synthetic llm-wiki that both real vault adapters accept. Reader reports may already be
 * in the folder. Rejects when one of the vault files already exists; it is never overwritten.
 */
export function writeSyntheticWikiVault(root: string): Promise<void>
