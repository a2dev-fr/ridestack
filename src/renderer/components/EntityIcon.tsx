import {
  ArrowSplit16Regular,
  Channel16Regular,
  Location16Regular,
  MailInbox16Regular,
  Megaphone16Regular,
} from '@fluentui/react-icons';
import type { EntityKind } from '../../shared/types';

/** The icon of an entity kind, the same in the sidebar and on the start page. */
export function EntityIcon({
  kind,
  className,
  ...rest
}: {
  kind: EntityKind;
  className?: string;
  /** Marks the icon for row styles (the selected row colours it). */
  'data-row-icon'?: string;
}) {
  const props = { className, ...rest };
  switch (kind) {
    case 'topic':
      return <Megaphone16Regular {...props} />;
    case 'subscription':
      return <MailInbox16Regular {...props} />;
    case 'exchange':
      return <ArrowSplit16Regular {...props} />;
    case 'address':
      return <Location16Regular {...props} />;
    default:
      return <Channel16Regular {...props} />;
  }
}
