// Small parts the GraphQL tab's views share: the shimmer rows while something is read.
import { Skeleton, SkeletonItem, makeStyles } from '@fluentui/react-components';

const useStyles = makeStyles({
  rows: { display: 'flex', flexDirection: 'column', gap: '8px', padding: '8px 12px' },
});

export function Shimmer({ rows = 6 }: { rows?: number }) {
  const styles = useStyles();
  return (
    <Skeleton className={styles.rows} aria-label="Reading…">
      {Array.from({ length: rows }, (_, i) => (
        <SkeletonItem key={i} size={16} style={{ width: `${55 + ((i * 37) % 40)}%` }} />
      ))}
    </Skeleton>
  );
}
