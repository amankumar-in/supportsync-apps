/* One icon component for the whole product, drawn with Phosphor. Names say what a thing is on our screens, so a different
   drawing is changed here once. 16 px icons are bold and 20 px and larger are regular, so every line is about 1.5 px. */
import { Key, Laptop, DeviceMobile, ScanSmiley, ListBullets, ListNumbers, Quotes, ArrowBendDoubleUpLeft, ArrowBendUpRight,
  ArrowBendUpLeft, ArrowClockwise, ArrowDown, ArrowLeft, ArrowRight, ArrowsClockwise, ArrowsDownUp, ArrowsLeftRight, ArrowUp, ArrowUUpLeft, Bank, Bell, Buildings, CalendarBlank, CalendarCheck, CalendarX, Camera, Car, CaretDown, CaretLeft, CaretRight, CaretUp, ChartBar, ChatCircle, Check,
  CheckCircle, CheckSquare, ClipboardText, Clock, ClockCountdown, ClockCounterClockwise, Columns, Copy, CurrencyCircleDollar, Database, DotsSixVertical, DotsThree, DownloadSimple, EnvelopeSimple, Export, Eye, EyeSlash, FileText, FirstAidKit, Flag, FloppyDisk, FolderSimple, FunnelSimple, GearSix, Globe,
  Handshake, Heartbeat, House, HouseLine, IdentificationCard, Info, Kanban, Lightbulb, LinkSimple, List, Lock, MagnifyingGlass, MapPin, Microphone, Moon, Notepad, Palette, Paperclip, PaperPlaneTilt, PencilSimple, Phone, Pill, Plugs, Plus, Printer, PushPin, Question, Repeat, ShareNetwork, ShieldCheck, ShieldWarning,
  SidebarSimple, Signature, SignOut, SlidersHorizontal, Sparkle, SquaresFour, Star, Stethoscope, Storefront, Syringe, Table, Tag, Translate, Trash, Tray, TreeStructure, UploadSimple, User, UserPlus, Users, UsersThree, VideoCamera, Warning, WarningCircle, X, XCircle,
  ChalkboardSimple, Circle, ClosedCaptioning, CornersOut, HandPalm, LockOpen, MicrophoneSlash, Pause, PhoneDisconnect, PhoneX, Play, Record, Screencast, Smiley, SpeakerHigh, Stop, ThumbsDown, ThumbsUp, VideoCameraSlash, Waveform, WifiSlash, Briefcase, Flask, Heart, SealCheck, Target,
} from '@phosphor-icons/react';

const DRAWINGS = {
  face: ScanSmiley,
  home: House, inbox: Tray, tasks: CheckSquare, calendar: CalendarBlank, members: UsersThree, referrals: ShareNetwork, clinical: Stethoscope, billing: CurrencyCircleDollar, documents: FolderSimple, reports: ChartBar, staff: IdentificationCard, partners: Handshake,
  search: MagnifyingGlass, plus: Plus, bell: Bell, ai: Sparkle, help: Question, settings: GearSix, admin: SlidersHorizontal, menu: List, sidebar: SidebarSimple, signout: SignOut, appearance: Palette, dark: Moon, density: SquaresFour, grid: SquaresFour, office: Buildings, bank: Bank, shop: Storefront, automation: TreeStructure, data: Database, plugs: Plugs, globe: Globe, person: User,
  down: CaretDown, up: CaretUp, left: CaretLeft, right: CaretRight, back: ArrowLeft, next: ArrowRight, rise: ArrowUp, fall: ArrowDown, more: DotsThree, close: X, check: Check, swap: ArrowsLeftRight, sort: ArrowsDownUp, list: ListBullets, numbers: ListNumbers, quote: Quotes, drag: DotsSixVertical,
  edit: PencilSimple, trash: Trash, copy: Copy, save: FloppyDisk, undo: ArrowUUpLeft, refresh: ArrowClockwise, sync: ArrowsClockwise, repeat: Repeat, download: DownloadSimple, upload: UploadSimple, export: Export, print: Printer, filter: FunnelSimple, columns: Columns, table: Table, board: Kanban, link: LinkSimple, attach: Paperclip, send: PaperPlaneTilt, reply: ArrowBendUpLeft, replyAll: ArrowBendDoubleUpLeft, forward: ArrowBendUpRight, pin: PushPin, view: Eye, hide: EyeSlash, lock: Lock, mic: Microphone, translate: Translate, addPerson: UserPlus,
  late: ClockCountdown, clock: Clock, history: ClockCounterClockwise, warning: Warning, error: WarningCircle, ok: CheckCircle, todo: Circle, info: Info, idea: Lightbulb, failed: XCircle, flag: Flag, star: Star, tag: Tag, shield: ShieldCheck, harm: ShieldWarning,
  key: Key, laptop: Laptop, mobile: DeviceMobile,
  offline: WifiSlash, phone: Phone, missed: PhoneX, video: VideoCamera, chat: ChatCircle, mail: EnvelopeSimple, visit: HouseLine, group: Users, place: MapPin, car: Car, arrived: CalendarCheck, noShow: CalendarX, signature: Signature, note: Notepad, assessment: ClipboardText, file: FileText, pill: Pill, vitals: Heartbeat, vaccine: Syringe, firstAid: FirstAidKit,
  micOff: MicrophoneSlash, videoOff: VideoCameraSlash, hand: HandPalm, screen: Screencast, record: Record, pause: Pause, stop: Stop, play: Play, captions: ClosedCaptioning, smile: Smiley, full: CornersOut, camera: Camera, speaker: SpeakerHigh, hangUp: PhoneDisconnect, whiteboard: ChalkboardSimple, unlock: LockOpen, sound: Waveform, target: Target, flask: Flask, heart: Heart, seal: SealCheck, briefcase: Briefcase, good: ThumbsUp, notGood: ThumbsDown,
} as const;
export type IconName = keyof typeof DRAWINGS;

/** `on` fills the icon: the page or area you are on. A label makes it a picture with a name; without one it is decoration. */
export function Icon({ name, size = 16, on, label, className, bold }: { name: IconName; size?: 12 | 16 | 20 | 24; on?: boolean; label?: string; className?: string; /** A sign of the top bar: drawn bold at every size. */ bold?: boolean }) {
  const Drawing = DRAWINGS[name];
  // The three dots are the only way to what they hold, so they are never drawn small (their weight is in design.css).
  return <Drawing data-icon={name} size={name === 'more' && size < 20 ? 20 : size} weight={on ? 'fill' : bold || size < 20 ? 'bold' : 'regular'} className={['ss-icon', className].filter(Boolean).join(' ')} {...(label ? { role: 'img', 'aria-label': label } : { 'aria-hidden': true })} />;
}
