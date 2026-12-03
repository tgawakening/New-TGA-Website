"use client";

import * as React from "react";
import type { ConversationDetail, MemberCardData, ProfileForm as ProfileData, ThreadView } from "@/lib/majlis/types";
import type { QueueData } from "@/lib/majlis/moderation";
import type { SponsorAdminData } from "@/lib/sponsor/admin";
import type { SponsoredStudentDetail } from "@/lib/sponsor/dashboard";
import type { MajlisApi } from "@/components/majlis/api";
import { ConversationView } from "@/components/majlis/conversation-view";
import { MemberDirectory } from "@/components/majlis/member-directory";
import { MemberProfileCard } from "@/components/majlis/member-profile-card";
import { ModerationQueue } from "@/components/majlis/moderation-queue";
import { ProfileForm } from "@/components/majlis/profile-form";
import { SponsorAdmin } from "@/components/sponsor/sponsor-admin";
import { SponsoredStudentView } from "@/components/sponsor/sponsored-student-view";
import { SAMPLE_SOURCE } from "../classwork/preview-clients";

/* DESIGN PREVIEW ONLY: the real components with in-memory actions. */

const ok = async () => ({ ok: true as const, data: null });
const API: MajlisApi = {
  poll: async () => null,
  earlier: async () => ({ messages: [], hasEarlier: false }),
  thread: async () => null,
  send: async () => ({ ok: true, data: "new" }),
  edit: ok,
  remove: ok,
  react: ok,
  pin: ok,
  read: ok,
  report: ok,
  moderate: ok,
  join: ok,
  mute: ok,
  slowMode: ok,
  upload: async () => ({ ok: false, error: "Uploads are off in the design preview." }),
};

/** How the preview's send behaves, to show each delivery state:
 *  ok (default, a short delay) · hang (stays sending) · fail · demo (1st ok, 2nd fails, then hangs). */
export type PreviewSend = "ok" | "hang" | "fail" | "demo";

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

export function PreviewConversation({ detail, thread, openThread, now, send = "ok" }: { detail: ConversationDetail; thread: ThreadView | null; openThread: boolean; now: string; send?: PreviewSend }) {
  const api = React.useMemo<MajlisApi>(() => {
    const sent = { n: 0 };
    return {
      ...API,
      thread: async (id) => (thread && thread.parent.id === id ? thread : null),
      async send() {
        const n = ++sent.n;
        const mode = send === "demo" ? (n === 1 ? "ok" : n === 2 ? "fail" : "hang") : send;
        if (mode === "hang") return new Promise<never>(() => {});
        await wait(mode === "fail" ? 500 : 700);
        return mode === "fail" ? { ok: false, error: "You seem to be offline." } : { ok: true, data: `sent-${n}` };
      },
    };
  }, [send, thread]);
  return <ConversationView initial={detail} api={api} fileSource={SAMPLE_SOURCE} backHref="/preview/majlis?screen=list" memberHref={detail.other ? "/preview/majlis?screen=profile" : null} pollMs={0} initialThread={openThread ? thread : null} now={new Date(now)} />;
}

const MEMBER_ACTIONS = { message: async () => null, restrict: async () => null };

export function PreviewDirectory(props: { members: MemberCardData[]; fields: string[]; interests: string[]; total: number; query: { q: string | null; field: string | null; interest: string | null } }) {
  return <MemberDirectory {...props} basePath="/preview/majlis" hasProfile actions={MEMBER_ACTIONS} />;
}

export function PreviewProfile({ member }: { member: MemberCardData }) {
  return <MemberProfileCard member={member} full actions={MEMBER_ACTIONS} directoryPath="/preview/majlis" />;
}

export function PreviewProfileForm({ initial }: { initial: ProfileData }) {
  return <ProfileForm initial={initial} accountName="Maryam Siddiqui" save={async () => null} />;
}

export function PreviewModeration({ data, now }: { data: QueueData; now: string }) {
  return <ModerationQueue data={data} actions={{ act: async () => null, lift: async () => null }} now={new Date(now)} conversationBase="/preview/majlis" />;
}

export function PreviewSponsorAdmin({ data }: { data: SponsorAdminData }) {
  return <SponsorAdmin data={data} actions={{ grant: async () => null, revoke: async () => null, link: async () => null, end: async () => null }} initialSponsor="sp-khadijah" initialStudents={["s-hamza", "s-layla"]} />;
}

export function PreviewSponsorStudent({ data }: { data: SponsoredStudentDetail }) {
  return <SponsoredStudentView data={data} basePath="/preview/majlis/sponsor" fileSource={SAMPLE_SOURCE} audioBase="/preview/files/sample" />;
}
