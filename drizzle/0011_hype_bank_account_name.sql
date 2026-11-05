UPDATE "document_bank_accounts"
SET "account_name" = 'HYPE MEDIA INDONESIA CV'
WHERE "company" = 'HYPE' AND "account_number" = '8833278078';

UPDATE "documents"
SET "bank_account_name" = 'HYPE MEDIA INDONESIA CV'
WHERE "bank_account_number" = '8833278078';
