// SQL Server and PostgreSQL in the connection forms' table (feature sql). Their dialog is their
// own (components/sql/SqlConnectDialog.tsx, four steps): ConnectionDialog opens it instead of
// these fields, which only say so.
import { Text } from '@fluentui/react-components';
import type { ConnectionSecret } from '../../../shared/types';
import { summarizeSql } from '../../../shared/sqlConnection';

export function SqlFields() {
  return <Text>SQL connections are made in their own steps.</Text>;
}

export function SqlDetails({ secret }: { secret: ConnectionSecret }) {
  if (secret.broker !== 'sqlserver' && secret.broker !== 'postgres') return null;
  return <Text>{summarizeSql(secret).endpoint}</Text>;
}

export function sqlUsable(secret: ConnectionSecret): boolean {
  return secret.broker === 'sqlserver' || secret.broker === 'postgres';
}
