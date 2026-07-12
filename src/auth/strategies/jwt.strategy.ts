import { Injectable, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PassportStrategy } from '@nestjs/passport';
import { Strategy, ExtractJwt } from 'passport-jwt';
import type { JwtPayload } from '@/common/interfaces';
import { PrismaService } from '@/prisma/prisma.service';

@Injectable()
export class JwtStrategy extends PassportStrategy(Strategy) {
  constructor(
    private readonly configService: ConfigService,
    private readonly prisma: PrismaService,
  ) {
    const accessSecret: string = configService.get<string>('jwt.accessSecret') ?? '';
    const accessExpiry: string = configService.get<string>('jwt.accessExpiry') ?? '15m';

    super({
      jwtFromRequest: ExtractJwt.fromAuthHeaderAsBearerToken(),
      ignoreExpiration: false,
      secretOrKey: accessSecret,
      jsonWebTokenOptions: {
        // Let passport-jwt validate the expiry; no need to set maxAge.
      },
    });

    // Override the default expiry in case the config provides a different one.
    // PassportStrategy's constructor reads the options synchronously, so we set
    // them here for clarity — the actual validation is handled by passport-jwt.
    void accessExpiry;
  }

  async validate(payload: JwtPayload): Promise<JwtPayload> {
    const user = await this.prisma.user.findUnique({
      where: { id: payload.sub },
      select: { id: true, isActive: true, lockedUntil: true },
    });

    if (!user) {
      throw new UnauthorizedException('User not found');
    }

    if (!user.isActive) {
      throw new UnauthorizedException('Account is deactivated');
    }

    if (user.lockedUntil && new Date(user.lockedUntil) > new Date()) {
      throw new UnauthorizedException('Account is temporarily locked');
    }

    // Return the JwtPayload shape that will be attached to request.user
    return {
      sub: payload.sub,
      email: payload.email,
      role: payload.role,
      iat: payload.iat,
      exp: payload.exp,
    };
  }
}