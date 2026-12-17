import { Body, Controller, Get, Headers, HttpCode, Param, Post, Put } from '@nestjs/common';
import { AppError } from '../../../platform/errors/index.js';
import { CurrentActor, NoHealth, Roles } from '../../../platform/http/index.js';
import { IdempotentOptional } from '../../../platform/idempotency/index.js';
import type { Actor } from '../../../platform/tenancy/index.js';
import { ChangeDecisions } from '../app/change-decisions.js';
import { DiffWeek } from '../app/diff-week.js';
import { EditContent } from '../app/edit-content.js';
import { ValidateWeek } from '../app/validate-week.js';
import { ChangeDecisionsDto, ContentBodyDto, validateWeekRequestSchema } from './content.dto.js';
import { VersionIdParamDto, ifMatchHeaderSchema } from './dto.js';

/** `If-Match`: a revisão como inteiro positivo, sem aspas. Mal escrito: 400. Ausente: `undefined` (a rota 51 responde 428 depois das checagens de estado). */
const revisionOf = (raw: string | undefined): number | undefined => {
  if (raw === undefined) return undefined;
  if (!ifMatchHeaderSchema.safeParse(raw).success) throw new AppError('VALIDATION_FAILED', 400);
  return Number(raw);
};

/**
 * Rotas 51, 52, 53 e 54 (HIST-ET-014), todas do treinador com vínculo ativo ao aluno da semana (sem vínculo, outra equipe ou versão inexistente: 404).
 * `@NoHealth()`: a lesão é lida por dentro, só pelo AccessGate e só com autorização `health` em vigor, e nunca sai na resposta.
 * Nenhuma rota aceita exceção para regra dura: o motor decide e a aprovação bloqueia.
 */
@NoHealth()
@Controller('v1')
export class ContentController {
  constructor(
    private readonly editor: EditContent,
    private readonly validator: ValidateWeek,
    private readonly differ: DiffWeek,
    private readonly decider: ChangeDecisions,
  ) {}

  @Roles('coach')
  @IdempotentOptional()
  @Put('week-versions/:versionId/content')
  @HttpCode(200)
  putContent(@CurrentActor() actor: Actor, @Param() p: VersionIdParamDto, @Headers('if-match') ifMatch: string | undefined, @Body() body: ContentBodyDto) {
    return this.editor.edit(actor, p.versionId, revisionOf(ifMatch), body.days);
  }

  @Roles('coach')
  @Post('week-versions/:versionId/validate')
  @HttpCode(200)
  validate(@CurrentActor() actor: Actor, @Param() p: VersionIdParamDto, @Body() raw: unknown) {
    // Sem corpo nenhum o Express entrega `undefined`, e o pipe global recusaria; aqui `undefined` vale como `{}` e o esquema estrito decide (ZodError vira 400).
    return this.validator.validate(actor, p.versionId, validateWeekRequestSchema.parse(raw ?? {}).days);
  }

  @Roles('coach')
  @Get('week-versions/:versionId/diff')
  @HttpCode(200)
  diff(@CurrentActor() actor: Actor, @Param() p: VersionIdParamDto) {
    return this.differ.diff(actor, p.versionId);
  }

  @Roles('coach')
  @IdempotentOptional()
  @Put('week-versions/:versionId/change-decisions')
  @HttpCode(200)
  decide(@CurrentActor() actor: Actor, @Param() p: VersionIdParamDto, @Headers('if-match') ifMatch: string | undefined, @Body() body: ChangeDecisionsDto) {
    return this.decider.decide(actor, p.versionId, revisionOf(ifMatch), body.decisions);
  }
}
