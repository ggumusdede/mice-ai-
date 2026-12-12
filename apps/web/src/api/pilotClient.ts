// Pilot onboarding — typed client (packages/shared/src/pilot.ts): staff invites, invite acceptance, KVKK aydınlatma metni link.
import type { InviteAcceptResponse, InviteUserInput, InviteUserResponse, InviteView, KvkkNoticeView } from '@mice/shared';
import { request } from './client';

const enc = encodeURIComponent;

export type KvkkPageKind = 'rfq' | 'quote' | 'rooming' | 'survey';

export const pilotApi = {
  /** admin only: creates the inactive user + single-use link and sends the invite from the admin's own address */
  invite: (b: InviteUserInput) => request<InviteUserResponse>('POST', '/users', b),
  inviteView: (token: string) => request<InviteView>('GET', `/public/invite/${enc(token)}`, undefined, { auth: false }),
  acceptInvite: (token: string, password: string) => request<InviteAcceptResponse>('POST', `/public/invite/${enc(token)}/accept`, { password }, { auth: false }),
  kvkkNotice: (kind: KvkkPageKind, token: string) => request<KvkkNoticeView>('GET', `/public/kvkk-notice/${kind}/${enc(token)}`, undefined, { auth: false }),
};
