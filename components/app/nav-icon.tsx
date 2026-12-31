import {
  ContactRoundIcon,
  HandCoinsIcon,
  HeartHandshakeIcon,
  ShieldCheckIcon,
  BellIcon,
  BookOpenIcon,
  CalendarClockIcon,
  ClipboardCheckIcon,
  CreditCardIcon,
  FolderOpenIcon,
  HomeIcon,
  InboxIcon,
  KeyRoundIcon,
  LayoutDashboardIcon,
  MailIcon,
  MessagesSquareIcon,
  NotebookPenIcon,
  UserRoundIcon,
  UsersRoundIcon,
  VideoIcon,
  WalletIcon,
  type LucideProps,
} from "lucide-react";
import type { NavIcon as NavIconKey } from "@/lib/app/nav";

const ICONS: Record<NavIconKey, React.ComponentType<LucideProps>> = {
  today: HomeIcon,
  classroom: BookOpenIcon,
  live: VideoIcon,
  notes: NotebookPenIcon,
  majlis: MessagesSquareIcon,
  notifications: BellIcon,
  messages: MailIcon,
  account: UserRoundIcon,
  sessions: CalendarClockIcon,
  progress: ClipboardCheckIcon,
  review: InboxIcon,
  earnings: WalletIcon,
  overview: LayoutDashboardIcon,
  students: UsersRoundIcon,
  payments: CreditCardIcon,
  resources: FolderOpenIcon,
  access: KeyRoundIcon,
  sponsor: HeartHandshakeIcon,
  members: ContactRoundIcon,
  moderation: ShieldCheckIcon,
  sponsors: HandCoinsIcon,
};

/** Decorative: every nav entry also carries a visible text label. */
export function NavIcon({ name, ...props }: { name: NavIconKey } & LucideProps) {
  const Icon = ICONS[name];
  return <Icon aria-hidden="true" {...props} />;
}
