/** Where the browser finds the VIOCHEM e-seal signer on the user's own computer. */
export const LOCAL_SIGNER = "http://localhost:8765";

/**
 * The link that starts the signer on this computer. The signer registers it for the Windows user the
 * first time it is run, so after that the page can start it without anyone opening it by hand.
 */
export const SIGNER_SCHEME = "viochem-signer";
export const START_SIGNER = `${SIGNER_SCHEME}:start`;
