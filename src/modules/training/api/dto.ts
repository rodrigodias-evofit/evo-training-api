import { createZodDto } from 'nestjs-zod';
import { alertIdParamSchema, athleteRefParamSchema, listPainAlertsQuerySchema, listSessionsQuerySchema, sessionIdParamSchema } from './sessions.dto.js';

// Classes de entrada das rotas 65 a 68. Os esquemas (e o contrato OpenAPI que os confere) moram em sessions.dto.ts; a rota 64 usa o corpo cru (sync.controller.ts).
export class AthleteRefParamDto extends createZodDto(athleteRefParamSchema) {}
export class SessionIdParamDto extends createZodDto(sessionIdParamSchema) {}
export class AlertIdParamDto extends createZodDto(alertIdParamSchema) {}
export class ListSessionsQueryDto extends createZodDto(listSessionsQuerySchema) {}
export class ListPainAlertsQueryDto extends createZodDto(listPainAlertsQuerySchema) {}
