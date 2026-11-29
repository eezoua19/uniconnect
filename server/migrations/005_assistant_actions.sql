-- Actions proposées par Uni (navigation, pré-remplissage) : JSON validé côté serveur, exécuté seulement après un clic de l'utilisateur.
ALTER TABLE assistant_messages ADD COLUMN actions TEXT;
