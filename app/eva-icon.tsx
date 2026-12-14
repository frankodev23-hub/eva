import {
  ArrowDownToLine, BellRing, CalendarDays, ChartNoAxesCombined, Check, ChevronDown, ChevronLeft, ChevronRight, ChevronUp, Clock3,
  CirclePlus, CreditCard, Eye, FileCheck2, FolderOpen, Globe2, LayoutDashboard, LogOut, MapPin, MessageSquareText,
  Menu, MoonStar, Pencil, ScanBarcode, Camera, Image, ReceiptText, RefreshCw, Route, Save, Search, Settings2, Sparkles, Sun, Trash2,
  Truck, UsersRound, WalletCards, X, Phone, TriangleAlert, Store, Tag,
} from "lucide-react";

const icons = {
  globe: Globe2, phone: Phone, alert: TriangleAlert, menu: Menu, edit: Pencil, scan: ScanBarcode, camera: Camera, image: Image, settings: Settings2, spark: Sparkles, sun: Sun, moon: MoonStar, search: Search, refresh: RefreshCw,
  calendar: CalendarDays, plus: CirclePlus, done: Check, close: X, invoice: ReceiptText, people: UsersRound,
  grid: LayoutDashboard, mapPin: MapPin, route: Route, bell: BellRing, message: MessageSquareText,
  view: Eye, download: ArrowDownToLine, save: Save, folder: FolderOpen, trash: Trash2, store: Store,
  logout: LogOut, left: ChevronLeft, right: ChevronRight, truck: Truck,
  sales: ChartNoAxesCombined, wallet: WalletCards, credit: CreditCard, delivery: FileCheck2,
  chevronDown: ChevronDown, chevronUp: ChevronUp, clock: Clock3, tag: Tag,
};

export function Icon({ name }: { name: keyof typeof icons }) {
  const Glyph = icons[name];
  return <Glyph className={`eva-icon eva-icon-${name}`} aria-hidden="true" strokeWidth={2} />;
}
