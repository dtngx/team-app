import {
  Archive,
  PenTool,
  TextQuote,
  BookOpen,
  Bookmark,
  Box,
  Briefcase,
  Building,
  Building2,
  Calendar,
  Camera,
  ChartColumn,
  Clock,
  Compass,
  Contact,
  DraftingCompass,
  Euro,
  FileSpreadsheet,
  FileText,
  Flag,
  Folder,
  FolderOpen,
  Hammer,
  Handshake,
  HardHat,
  House,
  Image,
  Inbox,
  Landmark,
  Layers,
  Leaf,
  Lightbulb,
  ListTodo,
  Lock,
  Mail,
  Map,
  MapPin,
  Package,
  PencilRuler,
  Phone,
  Presentation,
  Printer,
  Receipt,
  Ruler,
  Scale,
  Settings,
  Shapes,
  SquareCheck,
  Star,
  Sun,
  Table2,
  Target,
  Trees,
  Truck,
  User,
  Users,
  Wrench,
  type LucideIcon,
} from 'lucide-react';

/**
 * Icons für Seiten und Einträge: Vektor-Icons wie in der Seitenleiste.
 * Gespeichert als „i:name“ (z. B. „i:building-2“).
 */
export const PAGE_ICONS: Record<string, LucideIcon> = {
  'file-text': FileText,
  folder: Folder,
  'book-open': BookOpen,
  bookmark: Bookmark,
  archive: Archive,
  inbox: Inbox,
  building: Building,
  'building-2': Building2,
  house: House,
  landmark: Landmark,
  'hard-hat': HardHat,
  hammer: Hammer,
  wrench: Wrench,
  ruler: Ruler,
  'pencil-ruler': PencilRuler,
  'drafting-compass': DraftingCompass,
  layers: Layers,
  shapes: Shapes,
  box: Box,
  map: Map,
  'map-pin': MapPin,
  compass: Compass,
  trees: Trees,
  leaf: Leaf,
  sun: Sun,
  calendar: Calendar,
  clock: Clock,
  'list-todo': ListTodo,
  'square-check': SquareCheck,
  flag: Flag,
  target: Target,
  star: Star,
  lightbulb: Lightbulb,
  users: Users,
  user: User,
  contact: Contact,
  handshake: Handshake,
  phone: Phone,
  mail: Mail,
  briefcase: Briefcase,
  euro: Euro,
  receipt: Receipt,
  scale: Scale,
  'chart-column': ChartColumn,
  'file-spreadsheet': FileSpreadsheet,
  table: Table2,
  presentation: Presentation,
  image: Image,
  camera: Camera,
  printer: Printer,
  package: Package,
  truck: Truck,
  lock: Lock,
  settings: Settings,
};

export const iconValue = (name: string) => `i:${name}`;

/** Icon einer Seite; ohne eigenes Icon je nach Art (Seite, Datenbank). */
export function PageIcon({
  icon,
  kind,
  size = 16,
  fallback = true,
  open = false,
}: {
  icon: string | null | undefined;
  kind?: string;
  size?: number;
  /** Ordner: aufgeklappt zeigen. */
  open?: boolean;
  /** false: ohne eigenes Icon nichts zeigen (z. B. Zeilen in Tabellen). */
  fallback?: boolean;
}) {
  const Vector = icon?.startsWith('i:') ? PAGE_ICONS[icon.slice(2)] : undefined;
  if (Vector) return <Vector size={size} className="page-ic" aria-hidden />;
  // Ältere Einträge mit Zeichen-Icon bleiben lesbar.
  if (icon && !icon.startsWith('i:')) {
    return (
      <span className="emoji" style={{ fontSize: size - 2, width: size }}>
        {icon}
      </span>
    );
  }
  if (!fallback) return null;
  if (kind === 'folder') {
    const F = open ? FolderOpen : Folder;
    return <F size={size} className="page-ic" aria-hidden />;
  }
  if (kind === 'canvas') return <PenTool size={size} className="page-ic" aria-hidden />;
  if (kind === 'snippet') return <TextQuote size={size} className="page-ic" aria-hidden />;
  return kind === 'database' ? (
    <Table2 size={size} className="page-ic" aria-hidden />
  ) : (
    <FileText size={size} className="page-ic" aria-hidden />
  );
}
