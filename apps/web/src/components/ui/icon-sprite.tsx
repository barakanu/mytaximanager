import { createElement } from "react";
import {
  Archive,
  ArrowDown,
  ArrowUp,
  BookOpen,
  Calendar,
  CalendarCheck,
  CalendarRange,
  Camera,
  ChartColumn,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Copy,
  Download,
  ExternalLink,
  Eye,
  EyeOff,
  FileText,
  HandCoins,
  Info,
  LayoutDashboard,
  ListChecks,
  LogOut,
  Menu,
  MonitorSmartphone,
  Moon,
  Motorbike,
  NotebookPen,
  Pencil,
  Phone,
  Plus,
  Printer,
  Receipt,
  RefreshCw,
  Search,
  Settings,
  Sun,
  Target,
  Trash,
  TriangleAlert,
  Undo2,
  UserRound,
  Users,
  Wallet,
  WifiOff,
  X,
  type IconNode,
} from "lucide";
import { symbolId, type IconName } from "@/components/ui/icon";

/**
 * Which Lucide glyph each name draws.
 *
 * One set, Lucide, for every icon the application shows, so they share one
 * grid, one stroke and one corner. The names are the application's — what a
 * glyph stands for here — and this table is the one place a name meets a
 * drawing: a better glyph for "debts" is one line, not a search.
 */
const GLYPHS: Record<IconName, IconNode> = {
  today: CalendarCheck,
  expenses: Receipt,
  fleet: Motorbike,
  drivers: UserRound,
  dashboard: LayoutDashboard,
  performance: ChartColumn,
  profitability: Target,
  capital: Wallet,
  cashbook: BookOpen,
  debts: HandCoins,
  settings: Settings,
  signOut: LogOut,
  chevronDown: ChevronDown,
  chevronLeft: ChevronLeft,
  chevronRight: ChevronRight,
  arrowUp: ArrowUp,
  arrowDown: ArrowDown,
  plus: Plus,
  check: Check,
  alert: TriangleAlert,
  camera: Camera,
  download: Download,
  close: X,
  offline: WifiOff,
  sync: RefreshCw,
  open: ExternalLink,
  trash: Trash,
  edit: Pencil,
  info: Info,
  calendar: Calendar,
  undo: Undo2,
  // Three rules, not tiles: the menu must never be mistaken for the overview
  // it sits beside on a phone's bar.
  menu: Menu,
  phone: Phone,
  archive: Archive,
  sun: Sun,
  moon: Moon,
  device: MonitorSmartphone,
  file: FileText,
  search: Search,
  eye: Eye,
  eyeOff: EyeOff,
  users: Users,
  // A list with its boxes ticked: not the calendar-with-a-check of "today".
  tasks: ListChecks,
  week: CalendarRange,
  copy: Copy,
  print: Printer,
  logbook: NotebookPen,
};

/**
 * Every glyph, defined once per document.
 *
 * Drawn inline at each use, the chevron alone was written out 362 times on a
 * sixty-row expenses page — a third of its HTML was icon paths. Each icon is now
 * a `use` of a symbol defined here, in the root layout, so every page, the
 * offline page included, carries the set exactly once. The drawings are
 * Lucide's data, rendered here on the server: no icon is a client component,
 * and none costs the page a script.
 */
export function IconSprite() {
  return (
    <svg
      aria-hidden
      focusable={false}
      width="0"
      height="0"
      style={{ position: "absolute", overflow: "hidden" }}
    >
      {(Object.keys(GLYPHS) as IconName[]).map((name) => (
        <symbol key={name} id={symbolId(name)} viewBox="0 0 24 24">
          {GLYPHS[name].map(([tag, attributes], index) =>
            createElement(tag, { key: index, ...attributes }),
          )}
        </symbol>
      ))}
    </svg>
  );
}
