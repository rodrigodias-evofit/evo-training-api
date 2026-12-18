import type { Type } from '@nestjs/common';
import { AccessModule } from './modules/access/index.js';
import { AiModule } from './modules/ai/index.js';
import { AthletesModule } from './modules/athletes/index.js';
import { AuditModule } from './modules/audit/index.js';
import { BodyModule } from './modules/body/index.js';
import { CatalogModule } from './modules/catalog/index.js';
import { FeaturesModule } from './modules/features/index.js';
import { IdentityModule } from './modules/identity/index.js';
import { MediaModule } from './modules/media/index.js';
import { NutritionModule } from './modules/nutrition/index.js';
import { PdfModule } from './modules/pdf/index.js';
import { PrivacyModule } from './modules/privacy/index.js';
import { TeamsModule } from './modules/teams/index.js';
import { TrainingModule } from './modules/training/index.js';
import { WeeksModule } from './modules/weeks/index.js';
import { WodsModule } from './modules/wods/index.js';

/** Cada história que cria módulo de negócio acrescenta o módulo aqui. */
export const featureModules: Type<unknown>[] = [AuditModule, IdentityModule, TeamsModule, AccessModule, AthletesModule, CatalogModule, FeaturesModule, AiModule, WeeksModule, PdfModule, TrainingModule, WodsModule, MediaModule, NutritionModule, BodyModule, PrivacyModule];
