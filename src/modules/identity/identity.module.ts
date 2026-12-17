import { Module } from '@nestjs/common';
import { AuthController } from './api/auth.controller.js';
import { MeController } from './api/me.controller.js';

@Module({ controllers: [AuthController, MeController] })
export class IdentityModule {}
