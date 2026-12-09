// Keep the accepted guest credential and the revocation-retention horizon in
// sync. Staff, monitor and output credentials retain their existing lifetimes.
export const GUEST_MEDIA_TOKEN_SECONDS = 24 * 60 * 60;
export const GUEST_MEDIA_TOKEN_MS = GUEST_MEDIA_TOKEN_SECONDS * 1000;
export const GUEST_MEDIA_RENEWAL_LEAD_MS = 15 * 60 * 1000;
