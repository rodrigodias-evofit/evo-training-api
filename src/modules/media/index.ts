export { MediaModule } from './media.module.js';
export { PhotoService, type PhotoDto, type PhotoMeta, type StorePhotoInput } from './app/photo.service.js';
export { PhotoPolicyRegistry, type PhotoPolicy, type PhotoPurpose } from './domain/photo-policy.js';
export { PhotoDeletingHooks, type PhotoDeletingHook } from './domain/photo-deleting-hook.js';
// Contrato do sprint 6: o álbum (módulo body, HIST-ET-026) usa o mesmo ângulo e o mesmo link da foto.
export { photoAngleSchema, photoLinkResponseSchema } from './api/photo.dto.js';
export { MediaPrivacyParticipant } from './app/privacy.participant.js';
