import { driverFeatures } from '@getdory/app-protocol/driver';
import manifest from '../../dory.manifest.json';

export const features = driverFeatures(manifest.driver);
