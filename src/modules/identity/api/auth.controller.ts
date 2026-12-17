import { Body, Controller, HttpCode, HttpException, Post } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { LoginDto } from './dto/auth.dto.js';

// Etapa 1 (contrato): as rotas existem e respondem 501 até a etapa 2.
@Controller('v1/auth')
@Throttle({ default: { limit: 10, ttl: 60_000 } }) // 10 por minuto por IP
export class AuthController {
  @Post('login')
  @HttpCode(200)
  login(@Body() body: LoginDto): never {
    void body; // a etapa 2 usa o corpo
    throw new HttpException('NOT_IMPLEMENTED', 501);
  }

  @Post('logout')
  @HttpCode(204)
  logout(): never {
    throw new HttpException('NOT_IMPLEMENTED', 501);
  }
}
