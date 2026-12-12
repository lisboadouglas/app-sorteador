export type EventStatus = 'open' | 'drawn' | 'needs_redraw';

export interface EventSummary {
  id: number;
  name: string;
  description: string | null;
  eventDate: string;
  giftValue: number | null;
  signupDeadline: string;
  publicToken: string;
  publicUrl: string;
  status: EventStatus;
  drawnAt: string | null;
  drawVersion: number;
}

export interface ParticipantRow {
  id: number;
  name: string;
  email: string;
  isOrganizer: boolean;
  wishCount: number;
  viewedResult: boolean;
  locked: boolean;
}

export interface EventDetail extends EventSummary {
  participants: ParticipantRow[];
  exclusions: { id: number; aId: number; bId: number }[];
}

export interface PublicEvent {
  name: string;
  description: string | null;
  eventDate: string;
  giftValue: number | null;
  signupDeadline: string;
  open: boolean;
  drawn: boolean;
}

export interface Wish {
  id: number;
  title: string;
  link: string | null;
  photoUrl: string | null;
  position: number;
}

export interface Me {
  participant: { id: number; name: string; email: string; isOrganizer: boolean };
  event: {
    name: string;
    description: string | null;
    eventDate: string;
    giftValue: number | null;
    signupDeadline: string;
    drawn: boolean;
    publicToken: string;
  };
}

export interface Match {
  receiver: { id: number; name: string; wishes: Wish[] };
  drawVersion: number;
}
