-- Generic demonstration data. Replace these groups, services and counters for your deployment.
INSERT OR IGNORE INTO Service_Group (id, prefix, service_group_name, display_name, wait_sla_minutes) VALUES
  (1, 'A', 'general_enquiries', 'General Enquiries', 10),
  (2, 'B', 'billing', 'Billing', 10),
  (3, 'C', 'customer_support', 'Customer Support', 10),
  (4, 'D', 'technical_support', 'Technical Support', 10);

INSERT OR IGNORE INTO Service (id, service_name, display_name, service_group_id) VALUES
  (1, 'general_questions', 'General Questions', 1),
  (2, 'account_information', 'Account Information', 1),
  (3, 'invoice_enquiries', 'Invoice Enquiries', 2),
  (4, 'payment_assistance', 'Payment Assistance', 2),
  (5, 'service_consultation', 'Service Consultation', 3),
  (6, 'account_support', 'Account Support', 3),
  (7, 'technical_enquiries', 'Technical Enquiries', 4),
  (8, 'system_support', 'System Support', 4);

INSERT OR IGNORE INTO Counter (id, counter_name, display_name, service_group_id) VALUES
  (1, 'Counter 1', 'Counter 1', 1),
  (2, 'Counter 2', 'Counter 2', 1),
  (3, 'Counter 3', 'Counter 3', 2),
  (4, 'Counter 4', 'Counter 4', 2),
  (5, 'Counter 5', 'Counter 5', 3),
  (6, 'Counter 6', 'Counter 6', 3),
  (7, 'Counter 7', 'Counter 7', 4),
  (8, 'Counter 8', 'Counter 8', 4);

INSERT OR IGNORE INTO Staff (id, username, password_hash, display_name, role, counter_id)
VALUES (1, 'demo-staff', NULL, 'Demo Staff', 'qag', 1);
