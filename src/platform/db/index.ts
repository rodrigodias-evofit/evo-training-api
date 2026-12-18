export { Db, TenantContextMissingError, GlobalContextUnavailableError } from './db.js';
export { PrismaService, type TxClient } from './prisma.service.js';
export { DbModule } from './db.module.js';
export { tableRegistry, type TableEntry, type Scope } from './table-registry.js';
export { GateService, type GateUser } from './gate.js';
export { SideTransaction } from './side-transaction.js';
export { holdActiveUser } from './user-lock.js';
export { dbErrorText, isUniqueViolation, raisedText } from './pg-error.js';
export { dbEnum, dbEnumOrNull, dbEnumList, UnknownDbValueError } from './db-enum.js';
